(function () {
  if (window.__STONK_LIVE_SNIFFER_BRIDGE__) return;
  window.__STONK_LIVE_SNIFFER_BRIDGE__ = true;

  function isLivePage() {
    const path = location.pathname || '';
    return /\/workbench\/live\//i.test(path) || /\/streamer\/live\//i.test(path);
  }

  if (!isLivePage()) return;
  let lastProductSignature = '';
  let lastStatsSignature = '';
  let lastDomSignature = '';
  let lastPurchaseSignature = '';
  let lastApiCommentAt = 0;
  let lastApiEventAt = 0;
  let lastCommentsPollAt = 0;
  let domBaselineReady = false;
  let domBaselineIds = new Set();
  const COMMENTS_KEY = 'stonk_live_comments_recent';
  const EVENTS_KEY = 'stonk_live_events_recent';
  const PURCHASES_KEY = 'stonk_live_purchases_visible';
  const PINNED_PRODUCT_KEY = 'stonk_live_pinned_product';
  const LIVE_CTX_KEY = 'stonk_live_shop_context';
  const HOST_NAMES_KEY = 'stonk_auto_chat_host_names';
  let knownHostNames = new Set();

  function cleanText(v, limit = 300) {
    return String(v || '').replace(/\s+/g, ' ').trim().slice(0, limit);
  }

  function hashText(s) {
    let h = 0;
    for (let i = 0; i < s.length; i += 1) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return Math.abs(h).toString(36);
  }

  function canonicalText(v) {
    return cleanText(v, 220)
      .toLowerCase()
      .replace(/^host\s+/i, '')
      .replace(/^stonk\s*agency\s+/i, '')
      .replace(/^stonk\s*:\s*/i, '')
      .replace(/^[^:]{1,80}\s+ơi,?\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function itemMergeKey(item) {
    const body = canonicalText(item?.content || item?.text || item?.product_name || '');
    const user = canonicalText(item?.user_name || item?.user_id || '');
    const product = canonicalText(item?.product_no || item?.product_id || item?.sku_id || item?.product_name || '');
    return `${item?.kind || ''}|${item?.type || ''}|${item?.sender_role || ''}|${user}|${product}|${body}`;
  }

  function extSet(obj) {
    if (!obj) return;
    if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
      chrome.storage.local.set(obj);
      return;
    }
    if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
      chrome.runtime.sendMessage({ action: 'STONK_LIVE_STORAGE_SET', data: obj });
    }
  }

  function extGet(keys, cb) {
    if (typeof chrome !== 'undefined' && chrome?.storage?.local) {
      chrome.storage.local.get(keys, cb);
      return;
    }
    if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
      chrome.runtime.sendMessage({ action: 'STONK_LIVE_STORAGE_GET', keys }, resp => cb(resp?.data || {}));
      return;
    }
    cb({});
  }

  function extGetAsync(keys) {
    return new Promise(resolve => extGet(keys, resolve));
  }

  function rememberHostName(name) {
    const host = cleanText(name, 120);
    if (!host || knownHostNames.has(host.toLowerCase())) return;
    knownHostNames.add(host.toLowerCase());
    extGet([HOST_NAMES_KEY], data => {
      const list = Array.isArray(data[HOST_NAMES_KEY]) ? data[HOST_NAMES_KEY] : [];
      if (list.some(x => cleanText(x, 120).toLowerCase() === host.toLowerCase())) return;
      extSet({ [HOST_NAMES_KEY]: [host, ...list].slice(0, 12) });
    });
  }

  function mergeRecent(existing, incoming, limit = 160) {
    const map = new Map();
    [...(Array.isArray(existing) ? existing : []), ...incoming].forEach(item => {
      if (!item || !item.id) return;
      const key = itemMergeKey(item) || item.id;
      const prev = map.get(key);
      const isPurchase = /^purchase$/i.test(item.type || '');
      if (!prev || isPurchase || (item.captured_at || 0) > (prev.captured_at || 0)) map.set(key, item);
    });
    return Array.from(map.values()).sort((a, b) => (b.captured_at || 0) - (a.captured_at || 0)).slice(0, limit);
  }

  function pushRecent(key, items) {
    if (!items || !items.length) return;
    extGet([key], data => {
      extSet({ [key]: mergeRecent(data[key], items) });
    });
  }

  function getRoomId() {
    return location.href.match(/[?&]room_id=(\d{10,})/i)?.[1] || '';
  }

  async function getKnownRoomId() {
    const urlRoom = getRoomId();
    if (urlRoom) return urlRoom;
    const d = await extGetAsync(['lb_room_id']);
    return cleanText(d.lb_room_id || '', 40);
  }

  function classifyActivity(text) {
    const s = cleanText(text, 220);
    if (isHostDomText(s) || isBotEchoText(s)) return '';
    if (/Products clicks|Add to carts count|Items sold|Orders placed during your LIVE will show up here|Activity Orders|Lượt nhấp|Thêm vào giỏ hàng|Số món bán ra ghi nhận|Tất cả bình luận|Tất cả hoạt động|Thêm vào giỏ và\s+\d+\s+khác/i.test(s)) return '';
    if (/đã mua|purchase/i.test(s) && ((s.match(/đã mua|purchase/gi) || []).length > 1 || (s.match(/Số\s*\d+/gi) || []).length > 1)) return '';
    if (/đang xem sản phẩm|viewing product/i.test(s) && ((s.match(/đang xem sản phẩm|viewing product/gi) || []).length > 1 || (s.match(/Số\s*\d+/gi) || []).length > 1)) return '';
    if (/đã mua|mới mua|vừa mua|purchased|bought/i.test(s)) return 'purchase';
    if (/đang xem sản phẩm|đang xem|viewing product|viewed product/i.test(s)) return 'view_product';
    if (/thêm.*giỏ|added.*cart|add.*cart/i.test(s)) return 'add_to_cart';
    if (/vừa tham gia|đã tham gia|joined/i.test(s)) return 'join';
    return '';
  }

  function closestChatRoot(el) {
    let cur = el;
    for (let i = 0; cur && i < 7; i += 1, cur = cur.parentElement) {
      const text = cleanText(cur.innerText || cur.textContent || '', 900);
      if (/Trò chuyện|Tất cả bình luận|Nhập gì đó|0\s*\/\s*100/i.test(text)) return cur;
    }
    return null;
  }

  function isLikelyChatCard(el, raw, lines) {
    const r = el.getBoundingClientRect();
    if (!r || r.width < 120 || r.height < 24 || r.height > 190) return false;
    if (!closestChatRoot(el)) return false;
    if (/Phân tích LIVE|Tổng quan dữ liệu LIVE|Danh sách sản phẩm trong LIVE này|Flash Sale|Sản phẩm|Gợi ý|GMV đã ghi nhận/i.test(raw)) return false;
    if ((lines || []).some(x => /^(Trò chuyện|Tất cả bình luận|Tất cả hoạt động|Nhập gì đó|0\s*\/\s*100)$/i.test(x))) return false;
    return true;
  }

  function lineIsUiNoise(text) {
    const s = cleanText(text, 120);
    if (!s) return true;
    return /^(Khách|Host|Shop\/Host|Chủ phòng|DOM seller|DOM seller chuẩn|comment|Bình luận|Trò chuyện|Tất cả bình luận|Tất cả hoạt động|Nhập gì đó|0\s*\/\s*100)$/i.test(s);
  }

  function pickFirst(obj, keys) {
    for (const key of keys) {
      const val = obj && obj[key];
      if (val !== undefined && val !== null && String(val).trim() !== '') return val;
    }
    return '';
  }

  function pickTimestamp(obj) {
    const raw = pickFirst(obj, [
      'create_time', 'createTime', 'created_at', 'createdAt', 'timestamp', 'ts',
      'event_time', 'eventTime', 'send_time', 'sendTime', 'message_time', 'messageTime'
    ]);
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return Date.now();
    return n < 1e12 ? n * 1000 : n;
  }

  function detectSenderRole(userName, content, node) {
    const userText = cleanText(userName || '', 120);
    const metaText = cleanText([node?.role, node?.user_type, node?.userType, node?.identity].filter(Boolean).join(' '), 160);
    const contentText = cleanText(content || '', 220);
    if (userName && knownHostNames.has(cleanText(userName, 120).toLowerCase())) return 'shop';
    if (/host|seller|shop|moderator|admin|creator|chủ phòng/i.test(metaText)) return 'shop';
    if (/chủ phòng|host/i.test(userText)) return 'shop';
    if (/^stonk\s*:/i.test(contentText) || isBotEchoText(contentText)) return 'shop';
    return 'customer';
  }

  function isBotEchoText(text) {
    const s = cleanText(text, 260);
    if (/stonk\s*:/i.test(s)) return true;
    if (/AI\s*Chat\s*Bot\s*Stonk\s*bắt\s*đầu/i.test(s)) return true;
    if (/(shop cảm ơn|shop nhận đơn|shop xử lý đơn|ưu tiên đi đơn|bấm đặt|giữ deal|giữ giá|đã ghim|cả nhà)/i.test(s)
      && /(ơi|shop|chốt|đơn|giỏ|mua|deal|ưu đãi)/i.test(s)) return true;
    if (/\bơi,?\s+.*(đang xem|deal live|giá live|bấm đặt|chốt sớm|shop thấy|shop tư vấn)/i.test(s)) return true;
    return false;
  }

  function isHostDomText(text) {
    const s = cleanText(text, 300);
    if (/chủ phòng/i.test(s)) return true;
    if (/Ăn\s*Vặt\s*Nhật\s*Anh/i.test(s) && isBotEchoText(s)) return true;
    return false;
  }

  function normalizeLiveNode(node, sourceUrl) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return null;
    const isCommentsApi = /insights\/workbench\/live\/detail\/room\/comments/i.test(sourceUrl || '');
    const userObj = node.user || node.user_info || node.userInfo || node.author || {};
    const productObj = node.product || node.product_info || node.productInfo || node.item || {};
    const content = cleanText(pickFirst(node, [
      'content', 'comment', 'text', 'message', 'display_text', 'displayText',
      'comment_content', 'commentContent', 'comment_text', 'commentText',
      'comment_display', 'commentDisplay', 'msg', 'msg_content', 'message_text',
      'body', 'desc'
    ]), 220);
    const titleContent = cleanText(pickFirst(node, ['title', 'description']), 220);
    const userName = cleanText(
      pickFirst(node, ['user_name', 'username', 'user_nickname', 'nickName', 'nick_name', 'nickname', 'display_name', 'displayName', 'name', 'unique_id', 'uniqueId']) ||
      pickFirst(userObj, ['user_name', 'username', 'user_nickname', 'nickName', 'nick_name', 'nickname', 'display_name', 'displayName', 'name', 'unique_id', 'uniqueId']),
      80
    );
    const productName = cleanText(
      pickFirst(node, ['product_name', 'productName', 'product_title', 'title']) ||
      pickFirst(productObj, ['product_name', 'productName', 'title', 'name']),
      120
    );
    const productId = cleanText(
      pickFirst(node, ['product_id', 'productId', 'spu_id', 'spuId']) ||
      pickFirst(productObj, ['product_id', 'productId', 'spu_id', 'spuId']),
      40
    );
    const skuId = cleanText(pickFirst(node, ['sku_id', 'skuId']) || pickFirst(productObj, ['sku_id', 'skuId']), 40);
    const productNo = cleanText(pickFirst(node, ['product_no', 'productNo', 'product_index', 'rank']) || pickFirst(productObj, ['product_no', 'productNo', 'rank']), 40);
    const eventText = content || titleContent;
    const senderRole = detectSenderRole(userName, eventText, node);
    if (senderRole === 'shop' && (isBotEchoText(eventText) || isHostDomText([userName, eventText].join(' ')))) return null;
    const display = [userName, eventText, productName].filter(Boolean).join(' ');
    const activityType = classifyActivity(display || cleanText(JSON.stringify(node), 240));
    const id = cleanText(pickFirst(node, ['message_id', 'msg_id', 'comment_id', 'id', 'event_id']), 80) ||
      `${activityType || 'comment'}_${hashText(`${userName}|${eventText}|${productName}|${productNo}|${pickTimestamp(node)}`)}`;
    const capturedAt = pickTimestamp(node);
    if (activityType) {
      return {
        id,
        kind: 'event',
        type: activityType,
        source: isCommentsApi ? 'seller_live_comments_api' : 'seller_live_api',
        sender_role: senderRole,
        user_name: userName,
        content: eventText || display,
        product_name: productName,
        product_id: productId,
        sku_id: skuId,
        product_no: productNo || (eventText || display).match(/Số\s*\d+/i)?.[0] || '',
        captured_at: capturedAt,
        room_id: getRoomId(),
        url: sourceUrl || location.href
      };
    }
    if (content && looksLikeCommentContent(content) && (userName || /[?？]|bao nhiêu|giá|mua|size|ship|còn|chốt|số\s*\d+/i.test(content))) {
      return {
        id,
        kind: 'comment',
        source: isCommentsApi ? 'seller_live_comments_api' : 'seller_live_api',
        sender_role: senderRole,
        user_name: userName || 'Khách',
        content,
        product_name: productName,
        product_id: productId,
        sku_id: skuId,
        product_no: productNo,
        captured_at: capturedAt,
        room_id: getRoomId(),
        url: sourceUrl || location.href
      };
    }
    return null;
  }

  function extractLiveItems(json, sourceUrl) {
    const comments = [];
    const events = [];
    const seen = new Set();
    const scan = (node, depth = 0) => {
      if (!node || depth > 9) return;
      if (Array.isArray(node)) {
        node.forEach(item => scan(item, depth + 1));
        return;
      }
      if (typeof node !== 'object') return;
      const normalized = normalizeLiveNode(node, sourceUrl);
      if (normalized && !seen.has(normalized.id)) {
        seen.add(normalized.id);
        if (normalized.kind === 'event') events.push(normalized);
        else comments.push(normalized);
      }
      Object.keys(node).forEach(k => {
        if (/html|style|script|log|trace|avatar|image|url_list/i.test(k)) return;
        scan(node[k], depth + 1);
      });
    };
    scan(json);
    return { comments, events };
  }

  function isVisible(el) {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 8 && r.height > 8 && st.display !== 'none' && st.visibility !== 'hidden';
  }

  function textNodeTokens(limit = 900) {
    const out = [];
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const text = cleanText(node.nodeValue || '', 180);
        if (!text) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent || !isVisible(parent)) return NodeFilter.FILTER_REJECT;
        if (parent.closest?.('#stonk-live-auto-chat-panel')) return NodeFilter.FILTER_REJECT;
        if (/^(script|style|noscript)$/i.test(parent.tagName || '')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let node;
    while ((node = walker.nextNode()) && out.length < limit) {
      const text = cleanText(node.nodeValue || '', 180);
      if (text) out.push(text);
    }
    return out;
  }

  function textNodeItems(limit = 1100, root = document.body || document.documentElement) {
    const out = [];
    const walker = document.createTreeWalker(root || document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const text = cleanText(node.nodeValue || '', 180);
        if (!text) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent || !isVisible(parent)) return NodeFilter.FILTER_REJECT;
        if (parent.closest?.('#stonk-live-auto-chat-panel')) return NodeFilter.FILTER_REJECT;
        if (/^(script|style|noscript)$/i.test(parent.tagName || '')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let node;
    while ((node = walker.nextNode()) && out.length < limit) {
      const parent = node.parentElement;
      const r = parent.getBoundingClientRect();
      const text = cleanText(node.nodeValue || '', 180);
      if (text) out.push({ text, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
    }
    return out;
  }

  function findChatContainerElement() {
    const nodes = Array.from(document.querySelectorAll('div,section,aside,[role="region"],[class]')).filter(isVisible);
    let best = null;
    let bestScore = 0;
    for (const el of nodes) {
      if (el.closest?.('#stonk-live-auto-chat-panel')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 260 || r.height < 220) continue;
      const text = cleanText(el.innerText || el.textContent || '', 1800);
      if (!/Trò chuyện/i.test(text)) continue;
      let score = 0;
      if (/Tất cả bình luận/i.test(text)) score += 4;
      if (/Tất cả hoạt động/i.test(text)) score += 4;
      if (/Nhập gì đó|0\s*\/\s*100/i.test(text)) score += 5;
      if (/đã mua|vừa tham gia|đã tham gia|giá|shop|số\s*\d+/i.test(text)) score += 3;
      if (r.left > window.innerWidth * 0.45) score += 3;
      if (r.height > window.innerHeight * 0.35) score += 2;
      if (/Phân tích LIVE|GMV đã ghi nhận|Tổng quan dữ liệu LIVE/i.test(text)) score -= 6;
      const parentText = cleanText(el.parentElement?.innerText || '', 2200);
      if (parentText && parentText.length > text.length * 2.8) score += 1;
      if (score > bestScore) {
        best = el;
        bestScore = score;
      }
    }
    return bestScore >= 7 ? best : null;
  }

  function findLiveChatBounds(items = textNodeItems()) {
    const chatIndex = items.findIndex(x => /^Trò chuyện$/i.test(x.text));
    const filterCommentIndex = items.findIndex((x, idx) => idx > Math.max(0, chatIndex) && /^Tất cả bình luận$/i.test(x.text));
    const filterActivityIndex = items.findIndex((x, idx) => idx > Math.max(filterCommentIndex, 0) && /^Tất cả hoạt động$/i.test(x.text));
    const inputIndex = items.findIndex((x, idx) => idx > Math.max(filterActivityIndex, filterCommentIndex, chatIndex, 0) && /Nhập gì đó|0\s*\/\s*100/i.test(x.text));
    const purchaseStart = chatIndex >= 0 ? chatIndex + 1 : 0;
    const purchaseEnd = filterCommentIndex > purchaseStart ? filterCommentIndex : purchaseStart;
    const feedStart = Math.max(filterCommentIndex, filterActivityIndex) >= 0 ? Math.max(filterCommentIndex, filterActivityIndex) + 1 : purchaseEnd;
    const feedEnd = inputIndex > feedStart ? inputIndex : items.length;
    return { chatIndex, filterCommentIndex, filterActivityIndex, inputIndex, purchaseStart, purchaseEnd, feedStart, feedEnd };
  }

  function scopedLiveChatItems(kind) {
    const root = findChatContainerElement();
    const items = root ? textNodeItems(800, root) : textNodeItems();
    const b = findLiveChatBounds(items);
    if (kind === 'purchase') return items.slice(b.purchaseStart, b.purchaseEnd);
    return items.slice(b.feedStart, b.feedEnd);
  }

  function groupScopedRows(items) {
    const sorted = (items || [])
      .filter(x => x && !lineIsUiNoise(x.text) && !isCommentChromeText(x.text))
      .sort((a, b) => (a.y - b.y) || (a.x - b.x));
    const rows = [];
    for (const item of sorted) {
      const prev = rows[rows.length - 1];
      if (prev && Math.abs(prev.y - item.y) <= 16) {
        prev.items.push(item);
        prev.y = Math.round((prev.y + item.y) / 2);
      } else {
        rows.push({ y: item.y, items: [item] });
      }
    }
    return rows.map(row => {
      const texts = row.items.sort((a, b) => a.x - b.x).map(x => cleanText(x.text, 180)).filter(Boolean);
      return { y: row.y, texts, text: cleanText(texts.join(' '), 360) };
    }).filter(row => row.text);
  }

  function isSellerMetricText(text) {
    const s = cleanText(text, 180);
    if (!s) return false;
    if (/^(Phân tích LIVE|Tổng quan dữ liệu LIVE|Kịch bản|Gợi ý|Tổng quan phiên LIVE|Start time|Thời gian bắt đầu|Danh sách sản phẩm trong LIVE này|Flash Sale|Sản phẩm)$/i.test(s)) return true;
    if (/^(GMV|GMV Net|ROI LIVE|ROI|Đơn tổng|Đơn ads|Người xem duy nhất|Lượt hiển thị|Tỷ lệ nhấn vào|Thời lượng phiên|Thời lượng xem TB|Lượt nhấp vào|Tổng số|Đã bán|Còn|Kho|Tồn kho)\b/i.test(s)) return true;
    if (/^(Click and hold to drag|auto|Tắt|Bật|Tải LIVE|Tất cả|Thêm|Quà tặng|\+\d+)$/i.test(s)) return true;
    if (/^\[[^\]]+\]\s+.+\s+-\s+.+/i.test(s)) return true;
    if (/^\d+\s*(giây|phút|h|hơn|tr|k)?$/i.test(s)) return true;
    if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(s)) return true;
    return false;
  }

  function looksLikeRealChatText(text) {
    const s = cleanText(text, 180);
    if (!looksLikeCommentContent(s)) return false;
    if (isSellerMetricText(s)) return false;
    if (/^(Còn|Kho|Tồn kho)\s*[:：]/i.test(s)) return false;
    if (/^\+?\d+([,.]\d+)?\s*[kKmM]?$/.test(s)) return false;
    if (/^(Thêm|Quà tặng|Flash Sale|Sản phẩm|Tất cả)$/i.test(s)) return false;
    return /[?？]|(^|\s)(ạ|a|nha|nhé|shop|giá|ship|mua|chốt|còn|lấy|đặt|số|size|vị|bao nhiêu|bn|tư vấn)(\s|$)/i.test(s);
  }

  function isCommentChromeText(text) {
    return isSellerMetricText(text) || /^(Khách mới|Khách hàng quen|Khách mua ngắt quãng|Người theo dõi mới|Người theo dõi đang hoạt động|Người theo dõi|Người đăng ký|Mới|Tất cả bình luận|Tất cả hoạt động|LIVE|Bình luận|Trò chuyện|Hồ sơ khách hàng|Giới tính|Tuổi|Khu vực|Nhập gì đó|0 \/ 100)$/i.test(cleanText(text));
  }

  function looksLikeUserText(text) {
    const s = cleanText(text, 80);
    if (!s || s === ':' || isCommentChromeText(s)) return false;
    if (/^Số\s*\d+$/i.test(s) || /^(Mới|Người theo dõi|Người đăng ký)$/i.test(s)) return false;
    if (/^\d+([,.]\d+)?%?$/.test(s) || /^\d+\s*\/\s*\d+$/.test(s)) return false;
    if (/₫|Kết thúc sau|Lượt nhấp|Thêm vào giỏ hàng|Số món bán ra|GMV|Tỷ lệ|Thời lượng|Người xem/i.test(s)) return false;
    return /[A-Za-zÀ-ỹ0-9]/.test(s);
  }

  function looksLikeCommentContent(text) {
    const s = cleanText(text, 180);
    if (s.length < 2 || s.length > 160 || isCommentChromeText(s)) return false;
    if (/^(Hạng|Rank)\s*\d+$/i.test(s) || /^L\d+$/i.test(s)) return false;
    if (/^\d+$/.test(s) || /^[·•.]+$/.test(s)) return false;
    if (/^[:|]$/.test(s) || /^Số\s*\d+$/i.test(s) || /₫$/.test(s)) return false;
    if (/^(Từ|Còn|Đã ghim|Ghim|Bỏ ghim|Xem chi tiết|Tất cả|Thêm|Quà tặng|Flash Sale|Sản phẩm)$/i.test(s)) return false;
    if (/^(Tổng quan|Thời lượng|Lượt nhấp|Tỷ lệ|Người xem|Đã bán|Đơn|Chi phí|CTR|GMV|Danh sách sản phẩm)\b/i.test(s)) return false;
    if (/^(Còn|Kho|Tồn kho)\s*[:：]/i.test(s) || /^\+?\d+([,.]\d+)?\s*[kKmM]?$/.test(s)) return false;
    return /[A-Za-zÀ-ỹ0-9?？]/.test(s);
  }

  function extractStructuredDomComments() {
    const tokens = textNodeTokens();
    const comments = [];
    const seen = new Set();
    for (let i = 1; i < tokens.length - 1; i += 1) {
      if (tokens[i] !== ':') continue;
      let user = '';
      for (let j = i - 1; j >= Math.max(0, i - 5); j -= 1) {
        if (looksLikeUserText(tokens[j])) {
          user = cleanText(tokens[j], 70);
          break;
        }
      }
      const content = cleanText(tokens[i + 1], 160);
      if (!user || !looksLikeCommentContent(content)) continue;
      const windowText = tokens.slice(Math.max(0, i - 6), Math.min(tokens.length, i + 4)).join(' ');
      const role = detectSenderRole(user, content, {});
      if (role === 'shop' || /Chủ phòng|Host/i.test(windowText)) rememberHostName(user);
      if (isBotEchoText(content) && role !== 'shop') continue;
      const id = `dom_pair_${hashText(`${user}|${content}`)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      comments.push({
        id,
        kind: 'comment',
          source: 'seller_live_dom_pair',
          sender_role: role,
          user_name: user,
        content,
        captured_at: Date.now(),
        room_id: getRoomId(),
        url: location.href
      });
    }
    return comments.slice(-80);
  }

  function likelyNameScore(text) {
    const s = cleanText(text, 80);
    if (!s || lineIsUiNoise(s) || isSellerMetricText(s)) return -5;
    let score = 0;
    const words = s.split(/\s+/).filter(Boolean).length;
    if (s.length >= 2 && s.length <= 42) score += 2;
    if (words <= 5) score += 2;
    if (!/[?？]/.test(s)) score += 1;
    if (/^Số\s*\d+$/i.test(s) || /^(Mới|Người theo dõi|Người đăng ký)$/i.test(s)) score -= 8;
    if (/(giá|ship|shop|mua|chốt|còn|số\s*\d+|đang xem|vừa vào live|vừa tham gia|đã tham gia|thêm giỏ|đã mua|bắt đầu|comment|ưu tiên|deal|sale)/i.test(s)) score -= 4;
    if (/^stonk\s*:/i.test(s) || /AI\s*Chat\s*Bot/i.test(s)) score -= 6;
    return score;
  }

  function likelyContentScore(text) {
    const s = cleanText(text, 180);
    if (!s || lineIsUiNoise(s) || isSellerMetricText(s)) return -5;
    let score = 0;
    if (/[?？]/.test(s)) score += 4;
    if (/(giá|ship|shop|mua|chốt|còn|số\s*\d+|bao nhiêu|bn|vị|loại|sale|giảm|đặt|tư vấn|hi|hello|chào|dạ|ok)/i.test(s)) score += 3;
    if (/^(Mới|Người theo dõi|Người đăng ký)$/i.test(s) || /^Số\s*\d+$/i.test(s)) score -= 8;
    if (/vừa vào live|vừa tham gia|đã tham gia|đang xem sản phẩm/i.test(s)) score -= 6;
    if (/^stonk\s*:/i.test(s) || /AI\s*Chat\s*Bot/i.test(s)) score += 5;
    if (s.length > 24) score += 2;
    if (likelyNameScore(s) >= 4 && score < 4) score -= 2;
    return score;
  }

  function shouldReverseSequentialPair(a, b) {
    const first = cleanText(a, 180);
    const second = cleanText(b, 80);
    if (!looksLikeCommentContent(first) || !looksLikeUserText(second)) return false;
    if (/^(hi|hello|chào|ok|dạ|vâng|ừ|uh)$/i.test(first) && likelyNameScore(second) >= 3) return true;
    return likelyContentScore(first) > likelyNameScore(first) && likelyNameScore(second) >= likelyContentScore(second);
  }

  function extractSequentialDomComments() {
    const items = scopedLiveChatItems('feed');
    const comments = [];
    const seen = new Set();
    const rows = groupScopedRows(items);
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const line = cleanText(row.text, 260);
      if (!line || classifyActivity(line) || /đã mua|đang xem sản phẩm|vừa tham gia|đã tham gia|joined/i.test(line)) continue;
      if (/^Chủ phòng$/i.test(line) || isSellerMetricText(line)) continue;

      let user = '';
      let content = '';
      const colonParts = line.split(/\s+:\s+/);
      if (colonParts.length >= 2 && looksLikeUserText(colonParts[0])) {
        user = cleanText(colonParts.shift(), 70);
        content = cleanText(colonParts.join(': '), 160);
      } else {
        const texts = row.texts || [];
        const hostBadgeIndex = texts.findIndex(x => /Chủ phòng|Host/i.test(x));
        if (hostBadgeIndex > 0) {
          user = cleanText(texts[hostBadgeIndex - 1], 70);
          content = cleanText(texts.slice(hostBadgeIndex + 1).join(' '), 160);
        } else if (texts.length >= 2 && looksLikeUserText(texts[0])) {
          user = cleanText(texts[0], 70);
          content = cleanText(texts.slice(1).join(' '), 160);
        } else if (looksLikeUserText(line) && rows[i + 1] && Math.abs((rows[i + 1].y || 0) - (row.y || 0)) <= 42) {
          const nextLine = cleanText(rows[i + 1].text, 160);
          if (looksLikeCommentContent(nextLine) && !classifyActivity(nextLine)) {
            user = cleanText(line, 70);
            content = nextLine;
            i += 1;
          }
        }
      }
      if (!looksLikeUserText(user) || !looksLikeCommentContent(content)) continue;
      if (isBotEchoText(content) && detectSenderRole(user, content, {}) !== 'shop') continue;
      if (likelyContentScore(content) < 2) continue;
      if (classifyActivity(`${user} ${content}`) || /đã mua|đang xem sản phẩm|đã tham gia|vừa tham gia|joined/i.test(content)) continue;
      if (isSellerMetricText(user) || isSellerMetricText(content)) continue;
      const role = detectSenderRole(user, content, {});
      if (role === 'shop') rememberHostName(user);
      const id = `dom_seq_${hashText(`${user}|${content}`)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      comments.push({
        id,
        kind: 'comment',
        source: 'seller_live_dom_seq',
        sender_role: role,
        user_name: user,
        content,
        captured_at: Date.now(),
        room_id: getRoomId(),
        url: location.href
      });
      i += 1;
    }
    return comments.slice(-80);
  }

  function extractCardDomComments() {
    const comments = [];
    const seen = new Set();
    const nodes = Array.from(document.querySelectorAll('div,li,[role="listitem"]')).filter(isVisible);
    nodes.forEach(el => {
      const raw = String(el.innerText || el.textContent || '').replace(/\r/g, '\n').trim();
      if (!raw || raw.length > 650) return;
      const lines = raw.split(/\n+/).map(x => cleanText(x, 180)).filter(Boolean);
      if (lines.length < 2 || lines.length > 8) return;
      if (!isLikelyChatCard(el, raw, lines)) return;
      const rawRole = detectSenderRole('', raw, {});
      if (isBotEchoText(raw) && rawRole !== 'shop') return;
      if (/Phân tích LIVE|Tổng quan dữ liệu LIVE|Thời lượng xem TB|Click and hold to drag|Đã bán\s+\d+|Danh sách sản phẩm trong LIVE này|Flash Sale|Sản phẩm|Còn\s*[:：]|Quà tặng/i.test(raw)) return;
      const userIndex = lines.findIndex(x => looksLikeUserText(x) && !lineIsUiNoise(x));
      const user = userIndex >= 0 ? lines[userIndex] : '';
      const content = lines.slice(Math.max(0, userIndex + 1)).find(x =>
        x !== user &&
        !lineIsUiNoise(x) &&
        looksLikeCommentContent(x) &&
        !classifyActivity(x)
      );
      if (!user || !content) return;
      if (classifyActivity(raw) || /đã tham gia|vừa tham gia|joined|đã mua|đang xem sản phẩm/i.test(raw)) return;
      const role = /Chủ phòng|Host/i.test(raw) ? 'shop' : detectSenderRole(user, content, {});
      if (role === 'shop') rememberHostName(user);
      const id = `dom_card_${hashText(`${user}|${content}`)}`;
      if (seen.has(id)) return;
      seen.add(id);
      comments.push({
        id,
        kind: 'comment',
        source: 'seller_live_dom_card',
        sender_role: role,
        user_name: cleanText(user, 70),
        content: cleanText(content, 160),
        captured_at: Date.now(),
        room_id: getRoomId(),
        url: location.href
      });
    });
    return comments.slice(-80);
  }

  function extractDomPurchases() {
    const events = [];
    const seen = new Set();
    const tokens = scopedLiveChatItems('purchase').map(x => cleanText(x.text, 120)).filter(Boolean);
    for (let i = 1; i < tokens.length - 1; i += 1) {
      if (!/^(đã mua|mới mua|vừa mua)$/i.test(tokens[i])) continue;
      const user = cleanText(tokens[i - 1], 70);
      if (!looksLikeUserText(user) || isHostDomText(user) || isBotEchoText(user)) continue;
      let productNo = '';
      let price = '';
      for (let j = i + 1; j < Math.min(tokens.length, i + 6); j += 1) {
        if (!productNo && /^Số\s*\d+$/i.test(tokens[j])) productNo = tokens[j];
        if (!price && /[\d.,]+₫|[\d.,]+đ/i.test(tokens[j])) price = cleanText(tokens[j].replace(/^\|\s*/, ''), 40);
      }
      if (!productNo) continue;
      const content = cleanText(`${user} đã mua ${productNo}${price ? ' | ' + price : ''}`, 180);
      const id = `dom_purchase_${hashText(content)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      events.push({
        id,
        kind: 'event',
        type: 'purchase',
        source: 'seller_live_dom_purchase_current',
        sender_role: 'customer',
        user_name: user,
        content,
        product_no: productNo,
        price_text: price,
        captured_at: Date.now() - events.length,
        dom_rank: events.length,
        room_id: getRoomId(),
        url: location.href
      });
    }
    return events.slice(0, 40);
  }

  function extractDomActivities() {
    const events = [];
    const seen = new Set();
    const rows = groupScopedRows(scopedLiveChatItems('feed'));
    rows.forEach(row => {
      const line = cleanText(row.text, 220);
      if (!line || seen.has(line)) return;
      seen.add(line);
      if (isHostDomText(line) || isBotEchoText(line)) {
        const name = cleanText((row.texts || [])[0] || line.split(/\s+:\s+/)[0], 80);
        if (name) rememberHostName(name);
        return;
      }
      let type = classifyActivity(line);
      let user = '';
      let content = line;
      let productNo = line.match(/Số\s*\d+/i)?.[0] || '';
      const texts = row.texts || [];
      const joined = line.match(/^(.+?)\s+(vừa tham gia|đã tham gia|joined|vừa vào live)$/i);
      const viewed = line.match(/^(.+?)\s+(?:đang xem sản phẩm này|đang xem)\s*(Số\s*\d+)?/i);
      const carted = line.match(/^(.+?)\s+(?:đã thêm một sản phẩm vào giỏ|thêm giỏ|thêm vào giỏ)\s*(Số\s*\d+)?/i);
      if (joined) {
        type = 'join';
        user = cleanText(joined[1], 70);
        content = `${user} vừa vào live`;
      } else if (viewed) {
        type = 'view_product';
        user = cleanText(viewed[1], 70);
        productNo = productNo || cleanText(viewed[2] || '', 30);
        content = `${user} đang xem ${productNo || 'sản phẩm'}`;
      } else if (carted) {
        type = 'add_to_cart';
        user = cleanText(carted[1], 70);
        productNo = productNo || cleanText(carted[2] || '', 30);
        content = `${user} thêm giỏ ${productNo || 'sản phẩm'}`;
      } else if (type && texts.length >= 2 && looksLikeUserText(texts[0])) {
        user = cleanText(texts[0], 70);
      }
      if (type) {
        if (!looksLikeUserText(user)) return;
        if (/^(Tất cả bình luận|Tất cả hoạt động|Thêm vào giỏ và\s+\d+\s+khác)$/i.test(user)) return;
        events.push({
          id: `dom_evt_${hashText(`${type}|${user}|${productNo}|${content}`)}`,
          kind: 'event',
          type,
          source: 'seller_live_dom',
          sender_role: detectSenderRole('', line, {}),
          user_name: user,
          content,
          product_no: productNo,
          captured_at: Date.now(),
          room_id: getRoomId(),
          url: location.href
        });
      }
    });
    const seqComments = extractSequentialDomComments();
    const commentMap = new Map();
    [...seqComments].forEach(item => {
      if (item?.id && !commentMap.has(item.id)) commentMap.set(item.id, item);
    });
    const purchaseEvents = extractDomPurchases();
    const eventMap = new Map();
    [...purchaseEvents, ...events].forEach(item => {
      if (item?.id && !eventMap.has(item.id)) eventMap.set(item.id, item);
    });
    return { comments: Array.from(commentMap.values()).slice(-80), events: Array.from(eventMap.values()).slice(-80) };
  }

  async function sendChat(content) {
    const line = cleanText(content, 100);
    if (!line) throw new Error('Tin nhắn rỗng');
    const data = await extGetAsync(['lb_room_id', 'lb_ec_streamer_key', 'lb_last_chat_key']);
    const roomId = getRoomId() || data.lb_room_id;
    const key = data.lb_ec_streamer_key || data.lb_last_chat_key;
    if (!roomId || !key) return sendChatByDom(line);
    const params = new URLSearchParams({
      user_language: 'vi-VN',
      locale: 'vi-VN',
      aid: '253642',
      app_name: 'i18n_ecom_alliance',
      device_id: '0',
      device_platform: 'web',
      cookie_enabled: 'true',
      browser_language: navigator.language || 'vi-VN',
      browser_platform: navigator.platform || 'MacIntel',
      browser_name: 'Mozilla',
      browser_version: navigator.userAgent || '',
      browser_online: 'true',
      timezone_name: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Saigon',
      page_scene: '0',
      carrier_region: 'vn'
    });
    const res = await fetch(`https://shop.tiktok.com/api/v1/streamer_desktop/message/chat?${params.toString()}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: line,
        meta: { source: 2, app_id: 253642, room_id: String(roomId), ec_streamer_key: key },
        client_start_time_stamp_millisecond: String(Date.now())
      })
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.code !== 0) {
      const domResult = await sendChatByDom(line);
      return { ...domResult, api_error: json?.message || `Gửi API chat lỗi ${res.status}` };
    }
    return { ...json, stonk_send_method: 'api' };
  }

  async function pollLiveCommentsApi() {
    const t = Date.now();
    if (t - lastCommentsPollAt < 1200) return;
    lastCommentsPollAt = t;
    const roomId = await getKnownRoomId();
    if (!/^\d{10,}$/.test(roomId)) return;
    const params = new URLSearchParams({
      app_name: 'i18n_ecom_shop',
      device_id: '0',
      device_platform: 'web',
      cookie_enabled: 'true',
      screen_width: String(window.screen?.width || window.innerWidth || 1680),
      screen_height: String(window.screen?.height || window.innerHeight || 1050),
      browser_language: navigator.language || 'vi-VN',
      browser_platform: navigator.platform || 'MacIntel',
      browser_name: 'Mozilla',
      browser_version: navigator.userAgent || '',
      browser_online: 'true',
      timezone_name: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Saigon',
      vertical: '3'
    });
    try {
      const url = `https://shop.tiktok.com/api/v1/insights/workbench/live/detail/room/comments?${params.toString()}`;
      const res = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ request: { room_filter: { room_id: String(roomId) } } })
      });
      if (!res.ok) return;
      const json = await res.json().catch(() => null);
      if (!json) return;
      const extracted = extractLiveItems(json, url);
      if (extracted.comments.length || extracted.events.length) {
        if (extracted.comments.length) lastApiCommentAt = Date.now();
        if (extracted.events.length) lastApiEventAt = Date.now();
        pushRecent(COMMENTS_KEY, extracted.comments);
        pushRecent(EVENTS_KEY, extracted.events);
      }
    } catch (_) {}
  }

  function isEditableChatTarget(el) {
    if (!el) return false;
    const tag = (el.tagName || '').toLowerCase();
    const text = cleanText([el.getAttribute?.('placeholder'), el.getAttribute?.('aria-label'), el.innerText, el.textContent].filter(Boolean).join(' '), 160);
    return (tag === 'textarea' || tag === 'input' || el.isContentEditable) &&
      /nhập|comment|chat|message|bình luận|trò chuyện/i.test(text);
  }

  function findChatInput() {
    const all = Array.from(document.querySelectorAll('textarea,input,[contenteditable="true"],[role="textbox"]'));
    return all.find(isEditableChatTarget) || all.find(el => {
      const r = el.getBoundingClientRect();
      return r.width > 120 && r.height > 20 && r.top > window.innerHeight * 0.45;
    }) || null;
  }

  function setInputValue(el, value) {
    el.focus();
    if (el.isContentEditable) {
      try {
        document.execCommand('selectAll', false, null);
        document.execCommand('insertText', false, value);
      } catch (_) {
        el.textContent = value;
      }
    } else {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc?.set) desc.set.call(el, value);
      else el.value = value;
    }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function findSendButton(input) {
    const root = input.closest('form') || input.closest('div')?.parentElement || document;
    const buttons = Array.from(root.querySelectorAll('button,[role="button"],svg')).map(el => el.closest('button,[role="button"]') || el).filter(Boolean);
    return buttons.find(btn => {
      const r = btn.getBoundingClientRect();
      const label = cleanText([btn.getAttribute?.('aria-label'), btn.title, btn.innerText, btn.textContent].filter(Boolean).join(' '), 80);
      return r.width > 12 && r.height > 12 && !btn.disabled && (/gửi|send|submit/i.test(label) || r.left > input.getBoundingClientRect().right - 20);
    }) || null;
  }

  async function sendChatByDom(line) {
    const input = findChatInput();
    if (!input) throw new Error('Không thấy ô chat trên tab LIVE');
    setInputValue(input, line);
    await new Promise(r => setTimeout(r, 220));
    const btn = findSendButton(input);
    if (btn) {
      ['pointerdown', 'mousedown', 'mouseup', 'click'].forEach(type => {
        btn.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
      });
      return { code: 0, message: 'sent_by_dom', stonk_send_method: 'dom' };
    }
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
    return { code: 0, message: 'sent_by_dom_enter', stonk_send_method: 'dom_enter' };
  }

  function injectSniffer() {
    if (document.getElementById('stonk-page-sniffer')) return;
    const s = document.createElement('script');
    s.id = 'stonk-page-sniffer';
    s.src = chrome.runtime.getURL('src/page_sniffer.js');
    s.onload = () => s.remove();
    (document.documentElement || document.head || document.body).appendChild(s);
  }

  function extractLiveProducts(json) {
    const out = [];
    const seen = new Set();
    const scan = (node, depth = 0, arrayIndex = -1) => {
      if (!node || depth > 8) return;
      if (Array.isArray(node)) {
        node.forEach((item, idx) => scan(item, depth + 1, idx));
        return;
      }
      if (typeof node !== 'object') return;
      const id = String(node.product_id || node.productId || node.spu_id || node.spuId || node.id || '').trim();
      const name = String(node.title || node.name || node.product_name || node.productName || '').trim();
      if (id && name && !seen.has(id)) {
        const pinned = !!(
          node.is_pinned || node.pinned || node.pin_status || node.isPin || node.is_promotion ||
          /pinned|pinning|đã ghim|ghim/i.test(String(node.status || node.tag || node.product_status || node.extra || ''))
        );
        seen.add(id);
        out.push({
          id,
          product_id: id,
          name,
          title: name,
          image: node.image || node.image_url || node.cover || '',
          price: node.price || node.price_text || node.min_price || node.sale_price || '',
          product_no: node.product_no || node.rank || node.index || (arrayIndex >= 0 ? `Số${arrayIndex + 1}` : ''),
          pinned
        });
      }
      Object.keys(node).forEach(k => {
        if (/html|style|script|log|trace/i.test(k)) return;
        scan(node[k], depth + 1, -1);
      });
    };
    scan(json);
    return out;
  }

  function isStreamerDashboard() {
    return /\/streamer\/live\/product\/dashboard/i.test(location.pathname || '');
  }

	  function ensureAutoChatPanel() {
    let panel = document.getElementById('stonk-live-auto-chat-panel');
    if (panel) return panel;
    panel = document.createElement('div');
    panel.id = 'stonk-live-auto-chat-panel';
    panel.style.cssText = [
      'position:fixed',
      'left:280px',
      'top:72px',
      'width:min(920px,calc(100vw - 300px))',
      'height:calc(100vh - 96px)',
      'z-index:2147483646',
      'display:none',
      'border:1px solid rgba(180,74,255,.58)',
      'border-radius:12px',
      'overflow:hidden',
      'box-shadow:0 22px 70px rgba(0,0,0,.42)',
      'background:#120521'
    ].join(';');
    const bar = document.createElement('div');
    bar.style.cssText = 'height:38px;display:flex;align-items:center;justify-content:space-between;padding:0 10px;background:#1b0831;color:#fff;font:700 13px Arial;border-bottom:1px solid rgba(180,74,255,.35);cursor:move;user-select:none';
    bar.innerHTML = '<span>STONK Auto Chat LIVE</span><div style="display:flex;align-items:center;gap:6px"><button id="stonk-live-auto-chat-open-tab" title="Mở Auto Chat bằng tab extension nếu iframe bị Chrome chặn" style="border:1px solid rgba(34,211,238,.35);background:rgba(34,211,238,.12);color:#a5f3fc;border-radius:8px;height:26px;padding:0 9px;cursor:pointer;font-weight:900;font-size:11px">Mở tab</button><button id="stonk-live-auto-chat-close" style="border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.08);color:#fff;border-radius:8px;width:28px;height:26px;cursor:pointer;font-weight:900">×</button></div>';
    const iframe = document.createElement('iframe');
    iframe.src = chrome.runtime.getURL('pages/auto_chat.html?embedded=streamer');
    iframe.style.cssText = 'width:100%;height:calc(100% - 38px);border:0;background:#120521';
    panel.appendChild(bar);
    panel.appendChild(iframe);
    document.documentElement.appendChild(panel);
	    bar.querySelector('#stonk-live-auto-chat-open-tab')?.addEventListener('click', openAutoChatTab);
    bar.querySelector('#stonk-live-auto-chat-close')?.addEventListener('click', () => toggleAutoChatPanel(false));
    let drag = null;
    bar.addEventListener('mousedown', e => {
      if (e.target.closest('button')) return;
      const rect = panel.getBoundingClientRect();
      drag = { x: e.clientX, y: e.clientY, left: rect.left, top: rect.top };
      e.preventDefault();
    });
    document.addEventListener('mousemove', e => {
      if (!drag) return;
      const maxLeft = Math.max(8, window.innerWidth - panel.offsetWidth - 8);
      const maxTop = Math.max(8, window.innerHeight - panel.offsetHeight - 8);
      const left = Math.min(maxLeft, Math.max(8, drag.left + e.clientX - drag.x));
      const top = Math.min(maxTop, Math.max(8, drag.top + e.clientY - drag.y));
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
      panel.style.right = 'auto';
    });
    document.addEventListener('mouseup', () => { drag = null; });
	    return panel;
	  }

	  function openAutoChatTab() {
	    const url = chrome.runtime.getURL('pages/auto_chat.html?embedded=tab');
	    try {
	      chrome.runtime.sendMessage({ action: 'STONK_OPEN_AUTO_CHAT_TAB', url }, resp => {
	        const err = chrome.runtime.lastError;
	        if (err || !resp?.ok) {
	          try { window.open(url, '_blank', 'noopener,noreferrer'); } catch (_) {}
	        }
	      });
	    } catch (_) {
	      try { window.open(url, '_blank', 'noopener,noreferrer'); } catch (e) {}
	    }
	  }

	  function openAutoChatSurface() {
	    extGet(['stonk_auto_chat_live_runner', 'stonk_auto_chat_config', 'tt_livebeta_state'], data => {
	      const runner = data.stonk_auto_chat_live_runner || {};
	      const autoChatCfg = data.stonk_auto_chat_config || {};
	      const liveState = data.tt_livebeta_state || {};
	      const liteMode = runner.lite_mode !== undefined
	        ? runner.lite_mode !== false
	        : liveState.liteMode !== undefined
	          ? liveState.liteMode !== false
	          : autoChatCfg.auto_chat_lite_mode !== false;
	      if (liteMode) openAutoChatTab();
	      else toggleAutoChatPanel(true);
	    });
	  }

	  function toggleAutoChatPanel(forceOpen) {
	    const panel = ensureAutoChatPanel();
    const open = forceOpen === undefined ? panel.style.display === 'none' : !!forceOpen;
    panel.style.display = open ? 'block' : 'none';
    const btn = document.getElementById('stonk-live-auto-chat-tab');
    if (btn) {
      btn.style.background = open ? 'linear-gradient(135deg,#7c3aed,#22d3ee)' : 'linear-gradient(135deg,#1b0831,#31205a)';
      btn.style.color = '#fff';
    }
  }

  function findFlashSaleButton() {
    const nodes = Array.from(document.querySelectorAll('button,[role="button"],div,span')).filter(isVisible);
    const flashText = nodes.find(el => /^Flash Sale$/i.test(cleanText(el.innerText || el.textContent || '', 40)));
    return flashText?.closest('button,[role="button"]') || flashText || null;
  }

  function injectAutoChatLauncher() {
    if (!isStreamerDashboard() || document.getElementById('stonk-live-auto-chat-tab')) return;
    const flash = findFlashSaleButton();
    if (!flash || !flash.parentElement) return;
    const btn = document.createElement('button');
    btn.id = 'stonk-live-auto-chat-tab';
    btn.type = 'button';
    btn.textContent = 'Auto Chat';
    btn.style.cssText = [
      'margin-left:8px',
      'height:36px',
      'padding:0 14px',
      'border-radius:8px',
      'border:1px solid rgba(34,211,238,.42)',
      'background:linear-gradient(135deg,#1b0831,#31205a)',
      'color:#fff',
      'font:800 13px Arial',
      'cursor:pointer',
      'box-shadow:0 8px 20px rgba(0,0,0,.18)'
    ].join(';');
	    btn.addEventListener('click', openAutoChatSurface);
    flash.insertAdjacentElement('afterend', btn);
  }

  window.addEventListener('message', (event) => {
    const msg = event.data || {};
    if (msg.source !== 'STONK_PAGE_SNIFFER') return;

    if (msg.type === 'ROOM_ID_FOUND' && msg.room_id) {
      extSet({ lb_room_id: String(msg.room_id), lb_room_id_ts: Date.now() });
      console.log('[STONK] Live bridge saved room_id:', msg.room_id);
    }

    if (msg.type === 'CHAT_KEY_CAPTURED' && msg.ec_streamer_key) {
      extSet({ lb_ec_streamer_key: String(msg.ec_streamer_key), lb_last_chat_key: String(msg.ec_streamer_key) });
      console.log('[STONK] Live bridge saved chat key');
    }

    if (msg.type === 'LIVE_DASHBOARD_DATA' && msg.payload) {
      const products = extractLiveProducts(msg.payload);
      if (products.length) {
        const signature = products.map(p => p.id).join('|');
        if (signature !== lastProductSignature) {
          lastProductSignature = signature;
          extSet({ stonk_live_dashboard_products: products });
        }
        const pinned = products.find(p => p.pinned) || products.find(p => /đã ghim|ghim/i.test([p.name, p.title, p.product_no].filter(Boolean).join(' ')));
        if (pinned) extSet({ [PINNED_PRODUCT_KEY]: { ...pinned, captured_at: Date.now(), room_id: getRoomId() } });
      }
      if (msg.payload?.data?.stats) {
        const signature = JSON.stringify(msg.payload.data.stats);
        if (signature !== lastStatsSignature) {
          lastStatsSignature = signature;
	          extSet({
	            stonk_live_dashboard_capture: {
	              url: msg.url || '',
	              data: msg.payload,
	              room_id: location.href.match(/[?&]room_id=(\d{10,})/i)?.[1] || '',
	              captured_at: Date.now()
	            }
	          });
        }
      }
      if (products.length) console.log('[STONK] Live bridge captured dashboard products:', products.length);
    }

    if (msg.type === 'LIVE_MESSAGE_DATA' && msg.payload) {
      const extracted = extractLiveItems(msg.payload, msg.url || '');
      if (extracted.comments.length || extracted.events.length) {
        if (extracted.comments.length) lastApiCommentAt = Date.now();
        if (extracted.events.length) lastApiEventAt = Date.now();
        pushRecent(COMMENTS_KEY, extracted.comments);
        pushRecent(EVENTS_KEY, extracted.events);
      }
    }

    if (msg.type === 'STONK_SHOP_INFO' && msg.info) {
      extSet({
        [LIVE_CTX_KEY]: {
          shopId: String(msg.info.seller_id || ''),
          shopName: String(msg.info.shop_name || ''),
          roomId: getRoomId(),
          captured_at: Date.now(),
          url: location.href
        }
      });
    }
  });

  const urlRoom = location.href.match(/[?&]room_id=(\d{10,})/i)?.[1];
  if (urlRoom) extSet({ lb_room_id: urlRoom, lb_room_id_ts: Date.now() });
  extGet([HOST_NAMES_KEY], data => {
    knownHostNames = new Set((Array.isArray(data[HOST_NAMES_KEY]) ? data[HOST_NAMES_KEY] : []).map(x => cleanText(x, 120).toLowerCase()).filter(Boolean));
  });
  if (typeof chrome !== 'undefined' && chrome?.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (msg?.type === 'STONK_TOGGLE_AUTO_CHAT_PANEL') {
        openAutoChatSurface();
        sendResponse({ ok: true });
        return;
      }
      if (msg?.type === 'STONK_AUTO_CHAT_RESET_DOM_BASELINE') {
        domBaselineReady = false;
        domBaselineIds = new Set();
        lastDomSignature = '';
        sendResponse({ ok: true });
        return;
      }
      if (msg?.type !== 'STONK_AUTO_CHAT_SEND') return;
      sendChat(msg.content)
        .then(data => sendResponse({ ok: true, data }))
        .catch(err => sendResponse({ ok: false, error: err.message || String(err) }));
      return true;
    });
  }
  injectAutoChatLauncher();
  const launcherTimer = setInterval(() => {
    if (document.getElementById('stonk-live-auto-chat-tab')) {
      clearInterval(launcherTimer);
      return;
    }
    injectAutoChatLauncher();
  }, 5000);
  setInterval(() => {
    extGet([HOST_NAMES_KEY], data => {
      knownHostNames = new Set((Array.isArray(data[HOST_NAMES_KEY]) ? data[HOST_NAMES_KEY] : []).map(x => cleanText(x, 120).toLowerCase()).filter(Boolean));
    });
  }, 5000);
		  setInterval(() => {
		    pollLiveCommentsApi();
    const extracted = extractDomActivities();
    const allowDomEvents = Date.now() - lastApiEventAt >= 5000;
    const visiblePurchases = extracted.events.filter(x => /^purchase$/i.test(x.type || ''));
    const purchaseSignature = visiblePurchases.map(x => x.id).join('|');
    if (purchaseSignature !== lastPurchaseSignature) {
      lastPurchaseSignature = purchaseSignature;
      extSet({ [PURCHASES_KEY]: visiblePurchases.slice(0, 40) });
    }
    let events = allowDomEvents ? extracted.events : visiblePurchases;
    let comments = extracted.comments;
    const allIds = [...comments, ...events].map(x => x.id).filter(Boolean);
    if (!domBaselineReady) {
      domBaselineIds = new Set(allIds);
      domBaselineReady = true;
      lastDomSignature = allIds.join('|');
      return;
    }
    comments = comments.filter(x => !domBaselineIds.has(x.id));
    events = events.filter(x => !domBaselineIds.has(x.id));
    [...comments, ...events].forEach(x => { if (x?.id) domBaselineIds.add(x.id); });
    const signature = [...comments, ...events].map(x => x.id).join('|');
    if (!signature || signature === lastDomSignature) return;
    lastDomSignature = signature;
    pushRecent(COMMENTS_KEY, comments);
    pushRecent(EVENTS_KEY, events);
	  }, 1500);
  injectSniffer();
})();
