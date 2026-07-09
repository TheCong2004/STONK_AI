(function () {
  if (window.__STONK_PUBLIC_LIVE_BRIDGE__) return;
  window.__STONK_PUBLIC_LIVE_BRIDGE__ = true;

  const COMMENTS_KEY = 'stonk_live_comments_recent';
  const CTX_KEY = 'stonk_public_live_context';
  let lastSignature = '';

  function cleanText(v, limit = 240) {
    return String(v || '').replace(/\s+/g, ' ').trim().slice(0, limit);
  }

  function hashText(s) {
    let h = 0;
    for (let i = 0; i < s.length; i += 1) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return Math.abs(h).toString(36);
  }

  function detectSenderRole(userName, content) {
    const text = cleanText([userName, content].filter(Boolean).join(' '), 220);
    if (/host|seller|shop|moderator|admin|creator|chủ phòng|Ăn\s*Vặt\s*Nhật\s*Anh|stonk\s*:/i.test(text)) return 'shop';
    return 'customer';
  }

  function canonicalText(v) {
    return cleanText(v, 220).toLowerCase().replace(/^stonk\s*agency\s+/i, '').replace(/^stonk\s*:\s*/i, '').trim();
  }

  function isVisible(el) {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 8 && r.height > 8 && st.visibility !== 'hidden' && st.display !== 'none';
  }

  function normalizeLine(text) {
    let s = cleanText(text, 180);
    s = s.replace(/^LIVE\s+/i, '').replace(/^TikTok\s+/i, '').trim();
    return s;
  }

  function looksLikeComment(text) {
    if (!text || text.length < 2 || text.length > 120) return false;
    if (/^(LIVE|Theo dõi|Khám phá|Bắt đầu LIVE|Tìm kiếm|TikTok|For You)$/i.test(text)) return false;
    if (/^(Hạng|Rank)\s*\d+$/i.test(text) || /^L\d+$/i.test(text)) return false;
    if (/(Hạng|Rank)\s*\d+/.test(text) || /\d{8,}/.test(text)) return false;
    if (/^\d+$/.test(text) || /^[·•.]+$/.test(text)) return false;
    if (/Chào mừng bạn đến với TikTok LIVE|Đã lọc một số bình luận|Nhập câu hỏi|Bình luận/i.test(text)) return false;
    if (/đã tham gia|vừa tham gia|joined|sent|followed/i.test(text)) return false;
    return /[a-zA-ZÀ-ỹ0-9]/.test(text);
  }

  function isPublicLiveNoise(text) {
    const s = cleanText(text, 180);
    const numberTokens = s.match(/\b\d+\b/g) || [];
    if (numberTokens.length >= 4) return true;
    if (/(\bGG\b|Recharge|More Recharge|Rec Phiê|Kem ốc quế|Mảnh hy vọng|Yêu bạn|Đỉnh|Hoa\s+\d|LIVE goal|Ranking|Weekly|TikTok\s+\d|Quà|gift|rose|coin|xu)/i.test(s)) return true;
    return /Chào mừng bạn đến với TikTok LIVE|Đã lọc một số bình luận|Nhập câu hỏi|Bình luận|Đã gửi|sent a gift|vừa tham gia|đã tham gia|joined|followed|đang xem|đã mua|thêm vào giỏ|added to cart|For You|Following|Explore|TikTok Shop/i.test(s);
  }

  function looksLikeUserName(text) {
    const s = cleanText(text, 60);
    if (!s || s.length < 2 || s.length > 48) return false;
    if (/^\d+$/.test(s) || /^[·•.:]+$/.test(s)) return false;
    if (isPublicLiveNoise(s)) return false;
    if (/^(LIVE|TikTok|More|Recharge|Rec|For You|Following|Khám phá|Tìm kiếm)$/i.test(s)) return false;
    return /[a-zA-ZÀ-ỹ]/.test(s);
  }

  function looksLikeChatContent(text) {
    const s = cleanText(text, 160);
    if (!looksLikeComment(s) || isPublicLiveNoise(s)) return false;
    if (/^(Chủ phòng|Host|Shop|Moderator|Admin)$/i.test(s)) return false;
    return /[?？]|giá|ship|mua|chốt|còn|số\s*\d+|bao nhiêu|bn|vị|loại|sale|giảm|đặt|tư vấn|hi|hello|chào|ạ|nha|nhé|shop|ngon|free|không|ko|k\b/i.test(s);
  }

  function parseCommentLine(text) {
    const rawParts = String(text || '').replace(/\r/g, '\n').split(/\n+/).map(cleanText).filter(Boolean);
    const line = normalizeLine(text);
    if (!looksLikeComment(line) || isPublicLiveNoise(line)) return null;
    const parts = rawParts.length >= 2 ? rawParts : [];
    let user = '';
    let content = '';
    if (parts.length >= 2 && looksLikeUserName(parts[0]) && looksLikeChatContent(parts[1])) {
      user = parts[0];
      content = parts.slice(1).join(' ');
    } else if (/\s{2,}|:\s*/.test(line)) {
      const split = line.split(/\s{2,}|:\s*/).map(cleanText).filter(Boolean);
      if (split.length >= 2 && looksLikeUserName(split[0]) && looksLikeChatContent(split.slice(1).join(' '))) {
        user = split[0];
        content = split.slice(1).join(' ');
      }
    }
    if (!content) return null;
    user = cleanText(user, 60) || 'Khách';
    content = cleanText(content, 160);
    if (!looksLikeUserName(user) || !looksLikeChatContent(content)) return null;
    if (/^(TikTok LIVE|LIVE|Khách|Host)$/i.test(user)) user = 'Khách';
    return { user, content };
  }

  function extractDomComments() {
    const strongSelectors = [
      '[data-e2e*="live-comment"]',
      '[data-e2e*="comment-item"]',
      '[data-e2e*="chat-message"]',
      '[class*="LiveComment"]',
      '[class*="live-comment"]',
      '[class*="CommentItem"]',
      '[class*="comment-item"]',
      '[class*="ChatMessage"]'
    ].join(',');
    let nodes = Array.from(document.querySelectorAll(strongSelectors)).filter(isVisible);
    if (!nodes.length) {
      nodes = Array.from(document.querySelectorAll('[data-e2e], [role="listitem"], li, div'))
        .filter(isVisible)
        .filter(el => {
          const text = String(el.innerText || el.textContent || '').replace(/\r/g, '\n').trim();
          const lines = text.split(/\n+/).map(cleanText).filter(Boolean);
          if (lines.length < 2 || lines.length > 5) return false;
          if (isPublicLiveNoise(text)) return false;
          const r = el.getBoundingClientRect();
          if (r.height > 180 || r.width > Math.max(720, window.innerWidth * 0.55)) return false;
          return lines.some(looksLikeUserName) && lines.some(looksLikeChatContent);
        });
    }
    const candidates = nodes.map(el => String(el.innerText || el.textContent || '').replace(/\r/g, '\n').trim()).filter(Boolean);
    const out = [];
    const seen = new Set();
    for (const text of candidates) {
      const parsed = parseCommentLine(text);
      if (!parsed) continue;
      const role = detectSenderRole(parsed.user, parsed.content);
      const key = `${role}|${canonicalText(parsed.user)}|${canonicalText(parsed.content)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: `public_${hashText(key)}`,
        kind: 'comment',
        source: 'public_live_dom',
        user_name: parsed.user,
        sender_role: role,
        content: parsed.content,
        captured_at: Date.now(),
        url: location.href
      });
    }
    return out.slice(-40);
  }

  function mergeRecent(existing, incoming, limit = 120) {
    const map = new Map();
    [...incoming, ...(Array.isArray(existing) ? existing : [])].forEach(item => {
      if (!item || !item.id) return;
      const key = `${item.kind || ''}|${item.type || ''}|${item.sender_role || ''}|${canonicalText(item.content || item.text || '')}`;
      if (!map.has(key)) map.set(key, item);
    });
    return Array.from(map.values()).sort((a, b) => (b.captured_at || 0) - (a.captured_at || 0)).slice(0, limit);
  }

  function tick() {
    if (!/\/@[^/]+\/live/i.test(location.pathname)) return;
    const comments = extractDomComments();
    const signature = comments.map(x => x.id).join('|');
    if (!comments.length || signature === lastSignature) return;
    lastSignature = signature;
    chrome.storage.local.get([COMMENTS_KEY], data => {
      chrome.storage.local.set({
        [COMMENTS_KEY]: mergeRecent(data[COMMENTS_KEY], comments),
        [CTX_KEY]: {
          handle: location.pathname.match(/\/@([^/]+)\/live/i)?.[1] || '',
          url: location.href,
          captured_at: Date.now()
        }
      });
    });
  }

  setInterval(tick, 1000);
  setTimeout(tick, 500);
})();
