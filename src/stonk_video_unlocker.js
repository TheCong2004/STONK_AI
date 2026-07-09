(function stonkVideoUnlocker() {
  if (window.__STONK_VIDEO_UNLOCKER_INSTALLED__) return;
  window.__STONK_VIDEO_UNLOCKER_INSTALLED__ = true;
  window.__STONK_TPT_EXTERNAL_UNLOCKER__ = true;

  const PLAYER_ID = '__stonk_video_unlocker_player';
  const SHELL_ID = '__stonk_video_unlocker_shell';
  const STYLE_ID = '__stonk_video_unlocker_style';
  const TARGET_SELECTOR = [
    '[class*="DivVideoWrapper"]',
    '[class*="DivVideoContainer"]',
    '[data-e2e="recommend-list-item-container"]',
    '[data-e2e="browse-video-player"]',
    '[data-e2e="video-detail-player"]',
    '[data-e2e="video-player"]',
    '[class*="DivVideoPlayerContainer"]',
    '[class*="DivBrowserModeContainer"]',
    '.video-container'
  ].join(',');

  let enabled = true;
  let fetching = new WeakSet();
  let lastLocationVideoId = videoIdFromUrl(location.href);
  let pendingVideoUrl = '';
  let pendingVideoAt = 0;
  let scanTimer = null;
  let activeWrapper = null;
  const routeTimers = new Set();
  const retryAfterById = new Map();
  const inFlightIds = new Set();
  const lastFetchAtById = new Map();

  function videoIdFromUrl(value) {
    return (String(value || '').match(/\/(?:video|v)\/(\d+)/) || [])[1] || '';
  }

  function canonicalVideoUrl(value) {
    try {
      const url = new URL(value, location.href);
      const id = videoIdFromUrl(url.href);
      if (!id) return '';
      const author = (url.pathname.match(/^\/@[^/]+/) || [''])[0];
      return `https://www.tiktok.com${author}/video/${id}`;
    } catch {
      return '';
    }
  }

  function currentRequestMatches(targetUrl) {
    const requestedId = videoIdFromUrl(targetUrl);
    const locationId = videoIdFromUrl(location.href);
    return !requestedId || !locationId || requestedId === locationId;
  }

  function freshPendingVideoUrl() {
    if (!pendingVideoUrl || Date.now() - pendingVideoAt > 10000) return '';
    return pendingVideoUrl;
  }

  function resolveTargetUrl(wrapper) {
    const locationUrl = canonicalVideoUrl(location.href);
    if (locationUrl) return locationUrl;
    const pendingUrl = freshPendingVideoUrl();
    if (pendingUrl) return pendingUrl;
    const container = wrapper.closest('[data-e2e="recommend-list-item-container"], [class*="DivItemContainer"]') || wrapper;
    const anchor = container.querySelector('a[href*="/video/"], a[href*="/v/"]');
    return canonicalVideoUrl(anchor?.href || '');
  }

  function isVisible(element) {
    if (!element?.isConnected) return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 180 && rect.height > 220 && rect.bottom > -500 && rect.top < innerHeight + 500;
  }

  function nativeVideoIsBlocked(video) {
    if (!video) return true;
    const source = video.currentSrc || video.src || video.querySelector('source')?.src || '';
    if (!source || source === 'about:blank') return true;
    return video.readyState < 2 || !video.videoWidth || !Number.isFinite(video.duration) || video.duration <= 0;
  }

  function hasShopVideoBlocker(wrapper) {
    const selector = [
      '[class*="RegionBlock"]',
      '[class*="ShopBlock"]',
      '[class*="ShopVideoBlocker"]',
      '[class*="DivShopVideoOverlay"]',
      '[class*="video-region-block"]',
      '[data-e2e*="shop-video-blocker"]',
      '[data-e2e*="region-block"]'
    ].join(',');
    if (wrapper?.querySelector(selector) || document.querySelector(selector)) return true;
    const text = `${wrapper?.innerText || ''}\n${document.body?.innerText || ''}`;
    return /view\s+tiktok\s+shop\s+videos[\s\S]{0,100}tiktok\s+app|xem\s+video\s+tiktok\s+shop[\s\S]{0,100}(?:ứng\s+dụng|ung\s+dung|tiktok\s+app)|(?:view|watch|open)\s+in\s+(?:the\s+)?(?:tiktok\s+)?app|(?:mở|xem)\s+trong\s+ứng\s+dụng/i.test(text);
  }

  function removeLegacyPlayers() {
    document.getElementById('__stonk_video_injected_player')?.remove();
    document.getElementById('__stonk_video_fallback_surface')?.remove();
    document.querySelectorAll('[data-stonk-tpt-shop-injected="1"], [data-stonk-tpt-loader="1"]').forEach((element) => element.remove());
  }

  function cleanupPlayer(reason = 'unknown') {
    document.getElementById(SHELL_ID)?.remove();
    document.getElementById(PLAYER_ID)?.remove();
    document.querySelectorAll('[data-stonk-video-unlocker-loader="1"]').forEach((element) => element.remove());
    document.querySelectorAll('[data-stonk-video-unlocker-fixed="1"]').forEach((element) => {
      delete element.dataset.stonkVideoUnlockerFixed;
      delete element.dataset.stonkVideoUnlockerId;
      delete element.dataset.stonkVideoProductSpace;
    });
    fetching = new WeakSet();
    activeWrapper = null;
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      [data-stonk-video-unlocker-fixed="1"] video:not([data-stonk-video-unlocker-player="1"]) {
        display: none !important;
        visibility: hidden !important;
      }
      #${PLAYER_ID} {
        object-fit: contain !important;
        width: 100% !important;
        height: 100% !important;
        position: absolute !important;
        inset: 0 !important;
        z-index: 2 !important;
        background: #000 !important;
        border-radius: 6px !important;
      }
      #${SHELL_ID} {
        position: fixed !important;
        z-index: 2147483645 !important;
        overflow: hidden !important;
        background: #000 !important;
        border-radius: 6px !important;
        box-shadow: 0 12px 36px rgba(0, 0, 0, .28) !important;
      }
      #__stonk_video_product_popover {
        position: fixed !important;
        inset: 0 !important;
        z-index: 2147483647 !important;
        background: transparent !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        pointer-events: none !important;
      }
      #__stonk_video_product_popover > div {
        position: fixed !important;
        left: var(--stonk-product-panel-left, 16px) !important;
        top: var(--stonk-product-panel-top, 16px) !important;
        right: auto !important;
        transform: none !important;
        visibility: visible !important;
        pointer-events: auto !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function layoutShell(wrapper, shell, mediaRatio = 9 / 16) {
    if (!shell?.isConnected) return;
    if (!wrapper?.isConnected) {
      positionProductPopover();
      return;
    }
    const rect = wrapper.getBoundingClientRect();
    const gap = rect.width >= 820 ? 14 : 8;
    const productSpace = rect.width >= 820 ? 96 : 64;
    const hasProductPanel = !!document.getElementById('__stonk_video_product_popover');
    const panelReserve = hasProductPanel && rect.width >= 900 ? 374 : 0;
    const maxWidth = Math.max(220, rect.width - gap * 2 - panelReserve);
    const maxHeight = Math.max(260, rect.height - gap * 2);
    const safeRatio = mediaRatio > 0.35 && mediaRatio < 2.5 ? mediaRatio : 9 / 16;
    let width = Math.min(maxWidth, maxHeight * safeRatio);
    let height = width / safeRatio;
    if (height > maxHeight) {
      height = maxHeight;
      width = height * safeRatio;
    }
    shell.style.setProperty('width', `${Math.round(width)}px`, 'important');
    shell.style.setProperty('height', `${Math.round(height)}px`, 'important');
    const shiftLeft = rect.width >= 900 ? Math.min(64, Math.max(36, Math.round(rect.width * 0.045))) : 0;
    const shellTop = rect.top + Math.max(gap, Math.round((rect.height - height) / 2));
    const desiredCenter = rect.left + (rect.width - panelReserve) / 2 - shiftLeft;
    const minCenter = Math.max(gap, rect.left + gap) + width / 2;
    const maxCenter = Math.min(innerWidth - gap, rect.right - gap - panelReserve) - width / 2;
    const shellCenter = maxCenter >= minCenter
      ? Math.max(minCenter, Math.min(desiredCenter, maxCenter))
      : Math.max(width / 2 + gap, Math.min(desiredCenter, innerWidth - width / 2 - gap));
    shell.style.setProperty('top', `${Math.round(shellTop)}px`, 'important');
    shell.style.setProperty('left', `${Math.round(shellCenter)}px`, 'important');
    shell.style.setProperty('transform', 'translateX(-50%)', 'important');
    shell.style.removeProperty('right');
    wrapper.dataset.stonkVideoProductSpace = String(productSpace);
    positionProductPopover();
  }

  function createShell(wrapper) {
    document.getElementById(SHELL_ID)?.remove();
    const shell = document.createElement('div');
    shell.id = SHELL_ID;
    (document.body || document.documentElement).appendChild(shell);
    layoutShell(wrapper, shell);
    return shell;
  }

  function showLoader(shell) {
    const loader = document.createElement('div');
    loader.dataset.stonkVideoUnlockerLoader = '1';
    loader.style.cssText = 'position:absolute;inset:0;z-index:1000;background:rgba(0,0,0,.86);color:#fff;display:flex;align-items:center;justify-content:center;font:600 13px system-ui,sans-serif;';
    loader.textContent = 'Đang mở đúng video...';
    shell.appendChild(loader);
    return loader;
  }

  function installPlayer(wrapper, targetUrl, nativeVideo) {
    if (!wrapper || fetching.has(wrapper)) return;
    const targetId = videoIdFromUrl(targetUrl);
    if (!targetId) return;
    if ((retryAfterById.get(targetId) || 0) > Date.now()) return;
    if (inFlightIds.has(targetId)) return;
    if (Date.now() - (lastFetchAtById.get(targetId) || 0) < 5000) return;

    const existing = document.getElementById(PLAYER_ID);
    if (existing?.dataset.videoId === targetId) return;

    cleanupPlayer('install-player');
    removeLegacyPlayers();
    fetching.add(wrapper);
    inFlightIds.add(targetId);
    lastFetchAtById.set(targetId, Date.now());
    activeWrapper = wrapper;
    if (getComputedStyle(wrapper).position === 'static') wrapper.style.setProperty('position', 'relative', 'important');
    const shell = createShell(wrapper);
    const loader = showLoader(shell);

    chrome.runtime.sendMessage({ action: 'STONK_TIKWM_FETCH', url: targetUrl }, (response) => {
      fetching.delete(wrapper);
      inFlightIds.delete(targetId);
      if (!currentRequestMatches(targetUrl) || !shell.isConnected) {
        lastFetchAtById.delete(targetId);
        shell.remove();
        return;
      }
      const data = response?.data || {};
      const returnedId = String(data.id || data.aweme_id || data.item_id || '');
      const mediaUrls = Array.from(new Set([data.hdplay, data.play, data.wmplay].filter(Boolean)));
      if (chrome.runtime.lastError || !response?.ok || !mediaUrls.length || (returnedId && returnedId !== targetId)) {
        retryAfterById.set(targetId, Date.now() + 5000);
        loader.textContent = 'Không mở được video này';
        window.setTimeout(() => shell.remove(), 2500);
        return;
      }
      retryAfterById.delete(targetId);

      removeLegacyPlayers();
      document.getElementById(PLAYER_ID)?.remove();
      if (nativeVideo) {
        try {
          nativeVideo.pause();
          nativeVideo.removeAttribute('autoplay');
        } catch {}
      }

      const video = document.createElement('video');
      video.id = PLAYER_ID;
      video.dataset.videoId = targetId;
      video.dataset.stonkVideoUnlockerPlayer = '1';
      video.poster = data.cover || data.origin_cover || '';
      video.controls = true;
      video.autoplay = false;
      video.loop = true;
      video.muted = false;
      video.playsInline = true;
      video.preload = 'metadata';
      let mediaIndex = 0;
      let mediaReady = false;
      const finishLoading = () => {
        if (mediaReady) return;
        mediaReady = true;
        loader.remove();
      };
      video.addEventListener('loadedmetadata', () => {
        const ratio = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 9 / 16;
        if (wrapper.isConnected) layoutShell(wrapper, shell, ratio);
      }, { once: true });
      video.addEventListener('canplay', finishLoading, { once: true });
      video.addEventListener('error', () => {
        if (mediaIndex + 1 < mediaUrls.length) {
          mediaIndex += 1;
          video.src = mediaUrls[mediaIndex];
          video.load();
          return;
        }
        retryAfterById.set(targetId, Date.now() + 5000);
        loader.textContent = 'Nguồn video chưa sẵn sàng';
        window.setTimeout(() => {
          if (shell.isConnected && !mediaReady) shell.remove();
        }, 2500);
      });
      wrapper.dataset.stonkVideoUnlockerFixed = '1';
      wrapper.dataset.stonkVideoUnlockerId = targetId;
      shell.appendChild(video);
      video.src = mediaUrls[mediaIndex];
      window.setTimeout(() => {
        if (shell.isConnected && !mediaReady && video.readyState >= 2) finishLoading();
      }, 3500);
    });
  }

  function scan() {
    if (!enabled || !chrome.runtime?.id) return;
    ensureStyle();

    const locationId = videoIdFromUrl(location.href);
    if (locationId !== lastLocationVideoId) {
      lastLocationVideoId = locationId;
      cleanupPlayer('route-video-id-changed');
      removeLegacyPlayers();
    }

    const activePlayer = document.getElementById(PLAYER_ID);
    if (activePlayer) {
      if (!locationId || activePlayer.dataset.videoId === locationId) {
        const shell = document.getElementById(SHELL_ID);
        const ratio = activePlayer.videoWidth && activePlayer.videoHeight ? activePlayer.videoWidth / activePlayer.videoHeight : 9 / 16;
        if (activeWrapper?.isConnected && shell) layoutShell(activeWrapper, shell, ratio);
        else positionProductPopover();
        return;
      }
      cleanupPlayer('active-player-id-mismatch');
    }

    const wrapperSet = new Set(document.querySelectorAll(TARGET_SELECTOR));
    document.querySelectorAll('video:not([data-stonk-video-unlocker-player="1"])').forEach((video) => {
      let node = video.parentElement;
      for (let depth = 0; node && depth < 8; depth += 1, node = node.parentElement) {
        const rect = node.getBoundingClientRect();
        if (rect.width > 220 && rect.height > 260) wrapperSet.add(node);
      }
    });
    const wrappers = Array.from(wrapperSet)
      .filter((wrapper) => {
        if (!isVisible(wrapper)) return false;
        const rect = wrapper.getBoundingClientRect();
        const maxWidthRatio = innerWidth < 900 ? 0.99 : 0.86;
        const maxLeftRatio = innerWidth < 900 ? 0.95 : 0.78;
        return rect.left < innerWidth * maxLeftRatio && rect.width < innerWidth * maxWidthRatio && rect.height < innerHeight * 1.15;
      })
      .sort((a, b) => {
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        if (locationId) return br.width * br.height - ar.width * ar.height;
        return Math.abs((ar.top + ar.bottom) / 2 - innerHeight / 2) - Math.abs((br.top + br.bottom) / 2 - innerHeight / 2);
      });

    for (const wrapper of wrappers) {
      const nativeVideo = wrapper.querySelector('video:not([data-stonk-video-unlocker-player="1"])');
      if (!nativeVideoIsBlocked(nativeVideo) && !hasShopVideoBlocker(wrapper)) continue;
      const targetUrl = resolveTargetUrl(wrapper);
      if (!targetUrl) continue;
      installPlayer(wrapper, targetUrl, nativeVideo);
      break;
    }
  }

  function scheduleScan() {
    window.clearTimeout(scanTimer);
    scanTimer = window.setTimeout(scan, 180);
  }

  function queueScanBurst() {
    for (const delay of [60, 180, 420, 850, 1500, 2600, 4200]) {
      const timer = window.setTimeout(() => {
        routeTimers.delete(timer);
        scan();
      }, delay);
      routeTimers.add(timer);
    }
  }

  function findVideoAnchor(target) {
    if (!(target instanceof Element)) return null;
    if (target.closest('#__stonk_video_product_card, #__stonk_video_product_popover')) return null;
    const direct = target.closest('a[href*="/video/"], a[href*="/v/"]');
    if (direct) return direct;
    if (document.getElementById(PLAYER_ID) || lastLocationVideoId) return null;
    if (videoIdFromUrl(location.href)) return null;
    let node = target;
    for (let depth = 0; node && depth < 7; depth += 1, node = node.parentElement) {
      const rect = node.getBoundingClientRect();
      const anchor = node.querySelector?.('a[href*="/video/"], a[href*="/v/"]');
      if (anchor && rect.width >= 100 && rect.height >= 120 && rect.width <= 600) return anchor;
    }
    return null;
  }

  function positionProductPopover() {
    const popover = document.getElementById('__stonk_video_product_popover');
    const shell = document.getElementById(SHELL_ID);
    if (!popover || !shell) return;
    const shellRect = shell.getBoundingClientRect();
    const panel = popover.firstElementChild;
    const panelWidth = Math.min(340, innerWidth - 32);
    const panelHeight = Math.min(panel?.getBoundingClientRect().height || 520, innerHeight - 32);
    const gap = 18;
    const roomRight = innerWidth - shellRect.right - gap;
    let left;
    if (roomRight >= panelWidth + 16) left = shellRect.right + gap;
    else if (shellRect.left >= panelWidth + gap + 16) left = shellRect.left - panelWidth - gap;
    else left = Math.max(16, innerWidth - panelWidth - 16);
    const top = Math.max(16, Math.min(innerHeight - panelHeight - 16, shellRect.top + (shellRect.height - panelHeight) / 2));
    popover.style.setProperty('--stonk-product-panel-left', `${Math.round(left)}px`);
    popover.style.setProperty('--stonk-product-panel-top', `${Math.round(top)}px`);
  }

  function rememberProfileVideo(event) {
    const anchor = findVideoAnchor(event.target);
    const url = canonicalVideoUrl(anchor?.href || '');
    if (!url) return;
    pendingVideoUrl = url;
    pendingVideoAt = Date.now();
    cleanupPlayer(`profile-video-click:${event.type}:${event.target?.id || event.target?.tagName || 'unknown'}:${videoIdFromUrl(anchor.href)}`);
    removeLegacyPlayers();
    queueScanBurst();
  }

  chrome.storage.sync.get(['ext_settings'], (result) => {
    enabled = result?.ext_settings?.unlockShopVideo !== false;
    scheduleScan();
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'sync' || !changes.ext_settings?.newValue) return;
    enabled = changes.ext_settings.newValue.unlockShopVideo !== false;
    if (!enabled) cleanupPlayer('feature-disabled');
    else scheduleScan();
  });

  const observer = new MutationObserver(() => {
    positionProductPopover();
    scheduleScan();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('pointerdown', rememberProfileVideo, true);
  document.addEventListener('click', rememberProfileVideo, true);
  window.addEventListener('popstate', queueScanBurst);
  window.addEventListener('hashchange', queueScanBurst);
  window.addEventListener('pageshow', queueScanBurst);
  window.addEventListener('resize', () => {
    const shell = document.getElementById(SHELL_ID);
    const video = shell?.querySelector(`#${PLAYER_ID}`);
    if (activeWrapper && shell) layoutShell(activeWrapper, shell, video?.videoWidth && video?.videoHeight ? video.videoWidth / video.videoHeight : 9 / 16);
  });
  window.addEventListener('scroll', () => {
    const shell = document.getElementById(SHELL_ID);
    const video = shell?.querySelector(`#${PLAYER_ID}`);
    if (activeWrapper && shell) layoutShell(activeWrapper, shell, video?.videoWidth && video?.videoHeight ? video.videoWidth / video.videoHeight : 9 / 16);
  }, true);
  window.setInterval(scan, 1200);
  scheduleScan();
})();
