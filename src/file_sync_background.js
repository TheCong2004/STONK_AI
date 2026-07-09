(() => {
  const AUTH_KEY = 'stonk_v30_auth';
  const ACTIVE_KEY = 'stonk_tiktok_sync_active';
  const MANUAL_KEY = 'stonk_tiktok_manual_export';
  const ADS_SELECTION_KEY = 'stonk_tiktok_ads_selected_ids';
  const MAP_TASK_KEY = 'stonk_tiktok_latest_map_task_by_seller';
  const RANGE_FILE_CACHE_KEY = 'stonk_tiktok_export_file_by_range';
  const DOWNLOAD_TRACK_KEY = 'stonk_tiktok_download_tracks';
  const CREATED_TABS_KEY = 'stonk_tiktok_created_tab_ids';
  const ALL_KINDS = ['orders','map','ads','income','onhold','koc_creators','koc_videos','koc_orders'];
  const KIND_LABELS = {
    orders: 'Đơn hàng',
    map: 'Map SKU',
    ads: 'Ads',
    income: 'Income',
    onhold: 'Onhold',
    koc_creators: 'KOC Creator',
    koc_videos: 'Video KOC',
    koc_orders: 'Đơn KOC'
  };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  let pageEventQueue = Promise.resolve();
  const terminal = status => ['completed','failed'].includes(status);

  function kindLabel(kind) {
    return KIND_LABELS[kind] || String(kind || 'file');
  }
  function friendlySyncMessage(kind, status, message = '') {
    const label = kindLabel(kind);
    const raw = String(message || '').replace(/\s+/g, ' ').trim();
    const lower = raw.toLowerCase();
    if (status === 'queued') return 'Đang chờ đến lượt.';
    if (status === 'exporting') return `Đã gửi yêu cầu tạo file ${label} sang TikTok.`;
    if (status === 'waiting_file' || /poll|records|đang chờ file|task .*status/i.test(raw)) return `TikTok đang chuẩn bị file ${label}.`;
    if (status === 'retrying' || /lùi \d+ ngày|thử lại/i.test(raw)) return 'Dữ liệu hôm nay chưa sẵn sàng, hệ thống đang tự lùi ngày và thử lại.';
    if (status === 'uploading') {
      if (/server đã nhận|received/i.test(lower)) return `Hệ thống đã nhận một phần file ${label}, đang chờ phần còn lại.`;
      if (/service worker|tab tiktok|http \d+/i.test(raw)) return `Đang đổi cách tải file ${label} để tránh lỗi từ TikTok.`;
      return `Đang gửi file ${label} lên hệ thống.`;
    }
    if (status === 'completed') return `${label} đã xong.`;
    if (status === 'failed') {
      if (/không có dữ liệu|no data/i.test(raw)) return `${label} không có dữ liệu trong khoảng ngày đã chọn.`;
      if (/server|stonk|extension|job token|api\/tiktok-export|sync|unauthorized/i.test(lower)) return `${label} lỗi phiên STONK/server khi gửi file. Đăng nhập lại extension hoặc chạy lại job.`;
      if (/đăng nhập tiktok|login|passport/i.test(lower)) return `Cần đăng nhập TikTok đúng tài khoản rồi chạy lại ${label}.`;
      if (/không trả json|\/api\/|http 400|http 401|http 403|http 500/i.test(raw)) return `${label} chưa lấy được từ TikTok hoặc chưa gửi được lên server. Hãy mở Nhật ký đồng bộ để xem lỗi gốc.`;
      if (/quá thời gian|timeout|quá \d+ phút/i.test(raw)) return `${label} chờ quá lâu nên hệ thống đã bỏ qua file này.`;
      return `${label} bị lỗi, hãy thử chạy lại.`;
    }
    if (/download|tải/i.test(lower)) return `Đang tải file ${label}.`;
    return raw
      .replace(/\/api\/[^\s)]+/g, 'TikTok')
      .replace(/\bpoll\s*\d+/ig, 'đang chờ')
      .replace(/records=\d+/ig, '')
      .replace(/SHA\s+[a-f0-9]+/ig, '')
      .replace(/\b\d{4,}\s*bytes\b/ig, '')
      .replace(/\s*·\s*/g, ' · ')
      .trim() || 'Đang xử lý.';
  }

  function canonicalDate(value) {
    const match = String(value || '').trim().match(/^(\d{4})[-/.](\d{2})[-/.](\d{2})$/);
    if (!match) throw new Error(`Ngày không hợp lệ: ${value || '(trống)'}`);
    const y=Number(match[1]),m=Number(match[2]),d=Number(match[3]);
    const check=new Date(y,m-1,d);
    if(check.getFullYear()!==y||check.getMonth()!==m-1||check.getDate()!==d) throw new Error(`Ngày không tồn tại: ${value}`);
    return `${match[1]}-${match[2]}-${match[3]}`;
  }
  function dateMs(value, end=false) {
    const [y,m,d]=canonicalDate(value).split('-').map(Number);
    return String(new Date(y,m-1,d,end?23:0,end?59:0,end?59:0,end?999:0).getTime());
  }
  const DEFAULT_MAX_DAYS_BY_KIND = { ads:365, income:90, onhold:90, koc_creators:90, koc_videos:90, koc_orders:90 };
  function parseDate(value) {
    const [y,m,d]=canonicalDate(value).split('-').map(Number);
    return new Date(y,m-1,d);
  }
  function addDays(date, days) {
    const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    next.setDate(next.getDate() + Number(days || 0));
    return next;
  }
  function inclusiveDays(dateStart, dateEnd) {
    return Math.floor((parseDate(dateEnd).getTime() - parseDate(dateStart).getTime()) / 86400000) + 1;
  }
  function maxDaysMap(payload = {}) {
    return { ...DEFAULT_MAX_DAYS_BY_KIND, ...(payload.max_days || {}), ...(payload.maxDays || {}) };
  }
  function expectedFilesForKind(kind, dateStart, dateEnd, adsAccounts = [], maxDays = DEFAULT_MAX_DAYS_BY_KIND) {
    if (kind === 'ads') return Math.max(1, adsAccounts.length || 1);
    const limit = Number(maxDays[kind] || 0);
    if (!limit || limit <= 0) return 1;
    return Math.max(1, Math.ceil(inclusiveDays(dateStart, dateEnd) / limit));
  }
  function assertDateLimits(kinds, dateStart, dateEnd, maxDays = DEFAULT_MAX_DAYS_BY_KIND) {
    if (!kinds.includes('ads')) return;
    const limit = Number(maxDays.ads || 365);
    const today = new Date();
    const todayLocal = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const oldestAllowed = addDays(todayLocal, -(limit - 1));
    const start = parseDate(dateStart);
    const end = parseDate(dateEnd);
    const fmt = date => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
    if (inclusiveDays(dateStart, dateEnd) > limit || start < oldestAllowed || end > todayLocal) {
      throw new Error(`Ads chỉ hỗ trợ tối đa ${limit} ngày tính đến hiện tại. Hãy chọn khoảng ${fmt(oldestAllowed)} - ${fmt(todayLocal)} hoặc ngắn hơn.`);
    }
  }

  async function notify(active, payload) {
    const tabs = await chrome.tabs.query({ url: ['https://tool.stonkagency.vn/*','https://data.stonkagency.vn/*','http://localhost/*','http://127.0.0.1/*'] });
    await Promise.allSettled(tabs.filter(t => t.id).map(t => chrome.tabs.sendMessage(t.id, { action: 'STONK_APP_SYNC_UPDATE', request_id: active.requestId, payload })));
  }
  async function saveActive(active) { await chrome.storage.local.set({ [ACTIVE_KEY]: active }); }
  async function getActive() { return (await chrome.storage.local.get(ACTIVE_KEY))[ACTIVE_KEY] || null; }
  async function api(active, path, init = {}) {
    const response = await fetch(`${active.apiBase}${path}`, init);
    const json = await response.json().catch(() => ({}));
    if (!response.ok || json.ok === false) throw new Error(json.error || `HTTP ${response.status}`);
    return json;
  }
  async function readyTab(url, patterns) {
    let tab = (await chrome.tabs.query({ url: patterns })).find(t => t.id && !t.discarded);
    const created = !tab;
    if (!tab) {
      tab = await chrome.tabs.create({ url, active: false });
      const ids=(await chrome.storage.local.get(CREATED_TABS_KEY))[CREATED_TABS_KEY]||[];
      await chrome.storage.local.set({[CREATED_TABS_KEY]:[...new Set([...ids,tab.id])]});
    }
    const deadline = Date.now() + 30000;
    while (tab.id && Date.now() < deadline) { tab = await chrome.tabs.get(tab.id); if (tab.status === 'complete') break; await sleep(500); }
    const owned=(await chrome.storage.local.get(CREATED_TABS_KEY))[CREATED_TABS_KEY]||[];
    await sleep(2500); return {...tab, stonkCreated:created||owned.includes(tab.id)};
  }
  async function readyFinanceTab() {
    return readyTab('https://seller-vn.tiktok.com/finance/transactions?shop_region=VN&tab=to_settle_tab', ['*://seller-vn.tiktok.com/finance/*']);
  }
  async function sendExportMessage(tabId, message, opts = {}) {
    if (!tabId) throw new Error('Không xác định được tab TikTok để gửi lệnh export.');
    const files = opts.files || ['src/tiktok_file_export_content.js'];
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const result = await chrome.tabs.sendMessage(tabId, message);
        if (result?.ok === false) throw new Error(result.error || 'Tab TikTok từ chối lệnh export.');
        return result || { ok: true };
      } catch (error) {
        lastError = error;
        try {
          await chrome.scripting.executeScript({ target: { tabId }, files });
        } catch (injectError) {
          lastError = injectError;
        }
        await sleep(700 * attempt);
      }
    }
    throw new Error(`Không gửi được lệnh export vào tab TikTok: ${String(lastError?.message || lastError)}`);
  }
  function isConnectionError(err) {
    const m = String(err?.message || err || '').toLowerCase();
    return m.includes('receiving end does not exist')
        || m.includes('could not establish connection')
        || m.includes('message port closed')
        || m.includes('no tab with id')
        || m.includes('frame with id')
        || m.includes('the message port closed');
  }
  // Gửi message tới content script của tab Seller một cách bền bỉ: nếu content script
  // chưa sẵn sàng (đua thời gian document_idle / SPA redirect làm mất "receiving end"),
  // tự inject lại rồi thử lại vài lần trước khi bỏ cuộc. Cùng cơ chế với sendExportMessage.
  async function sendSellerMessageResilient(tabId, message, opts = {}) {
    if (!tabId) throw new Error('Không xác định được tab Seller để gửi lệnh.');
    const files = opts.files || ['src/tiktok_file_export_content.js'];
    const attempts = opts.attempts || 4;
    let lastError = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await chrome.tabs.sendMessage(tabId, message);
      } catch (error) {
        lastError = error;
        try {
          await chrome.scripting.executeScript({ target: { tabId }, files });
        } catch (injectError) {
          lastError = injectError;
        }
        await sleep(600 * attempt);
      }
    }
    const err = new Error(String(lastError?.message || lastError || 'unknown'));
    err.isConnectionError = isConnectionError(lastError);
    throw err;
  }
  function sellerLoginRequired(tab) {
    const url = String(tab?.url || '');
    if (!url) return true;
    const parsed = (() => { try { return new URL(url); } catch { return null; } })();
    if (!parsed || !parsed.hostname.endsWith('tiktok.com')) return true;
    return /(?:login|passport|accounts?)/i.test(`${parsed.pathname}${parsed.search}`) || !parsed.hostname.startsWith('seller-');
  }
  const SELLER_LOGIN_MESSAGE = 'Chưa đăng nhập TikTok Seller Center trong Chrome này. Extension đã mở tab Seller; hãy đăng nhập, quay lại App/popup và bấm lại. Nếu Seller đang đăng nhập ở profile Chrome khác, hãy mở extension trong đúng profile đó.';
  async function getSellerContext() {
    const sellerTab = await readyTab('https://seller-vn.tiktok.com/ads-creation/dashboard?type=product&shop_region=VN', ['*://seller-vn.tiktok.com/ads-creation/*']);
    if (sellerLoginRequired(sellerTab)) { if (sellerTab?.id) await chrome.tabs.update(sellerTab.id, {active:true}).catch(()=>{}); throw new Error(SELLER_LOGIN_MESSAGE); }
    let accountResult;
    try {
      accountResult = await sendSellerMessageResilient(sellerTab.id, { action:'STONK_SYNC_LOAD_ADS_ACCOUNTS', options:{apiContext:{}} });
    } catch (error) {
      if (sellerTab?.id) await chrome.tabs.update(sellerTab.id, {active:true}).catch(()=>{});
      // Đã đăng nhập (qua sellerLoginRequired) nhưng vẫn không nối được content script sau
      // nhiều lần inject/retry -> đây là lỗi KẾT NỐI, không phải chưa đăng nhập. Báo đúng bản chất.
      if (error?.isConnectionError) {
        throw new Error(`Không kết nối được tới tab Seller sau nhiều lần thử. Hãy để tab Seller (ads-creation) tải xong hoặc F5 tab đó rồi bấm lại. (${String(error?.message || error)})`);
      }
      throw new Error(`${SELLER_LOGIN_MESSAGE} (${String(error?.message || error)})`);
    }
    if (!accountResult?.ok) {
      if (sellerTab?.id) await chrome.tabs.update(sellerTab.id, {active:true}).catch(()=>{});
      throw new Error(`${accountResult?.error || 'Không lấy được thông tin shop'}. ${SELLER_LOGIN_MESSAGE}`);
    }
    const primary = accountResult.accounts?.find(a => a.isPrimary) || accountResult.accounts?.find(a => String(a.aadvid) === String(accountResult.primaryAdvId)) || accountResult.accounts?.[0];
    return { sellerTab, accountResult, primary, apiContext:{ oec_seller_id:accountResult.sellerId, seller_id:accountResult.sellerId, aadvid:primary?.aadvid, bc_id:accountResult.bcId } };
  }
  async function preflight(payload={}) {
    const dateStart=canonicalDate(payload.date_start),dateEnd=canonicalDate(payload.date_end);
    const kinds=Array.from(new Set((payload.kinds||ALL_KINDS).filter(kind=>ALL_KINDS.includes(kind))));
    const maxDays=maxDaysMap(payload);
    assertDateLimits(kinds,dateStart,dateEnd,maxDays);
    const {sellerTab,accountResult,primary}=await getSellerContext();
    const cached=await cachedRangeFiles(accountResult.sellerId,dateStart,dateEnd);
    const map=await latestMapTask(accountResult.sellerId);
    const candidates={};
    for(const kind of kinds){
      const item=kind==='map'?map:cached[kind];
      candidates[kind]=item?{availability:kind==='map'?'latest':'exact',task_id:item.taskId||'',file_name:item.fileName||'',date_start:item.dateStart||dateStart,date_end:item.dateEnd||dateEnd,saved_at:item.savedAt||item.updatedAt||0,default_action:'reuse'}:{availability:'none',default_action:'create'};
    }
    const requested=new Set(await selectedAdsIds(payload));const selected=(accountResult.accounts||[]).filter(account=>requested.has(String(account.aadvid)));const adsAccounts=selected.length?selected:(primary?[primary]:[]);
    const options={dateStart,dateEnd,dateStartMs:dateMs(dateStart),dateEndMs:dateMs(dateEnd,true),cachedRangeFiles:cached,mapCachedTaskId:map?.taskId||'',apiContext:{oec_seller_id:accountResult.sellerId,seller_id:accountResult.sellerId,aadvid:primary?.aadvid,bc_id:accountResult.bcId},adsAccounts,maxDays,max_days:maxDays};
    const sellerKinds=kinds.filter(kind=>!kind.startsWith('koc_'));
    if(sellerKinds.length){const inspected=await chrome.tabs.sendMessage(sellerTab.id,{action:'STONK_SYNC_PREFLIGHT',kinds:sellerKinds,options}).catch(()=>null);Object.assign(candidates,inspected?.result||{});}
    let affiliateTab=null;
    const affiliateKinds=kinds.filter(kind=>kind.startsWith('koc_'));
    if(affiliateKinds.length){affiliateTab=await readyTab('https://affiliate.tiktok.com/data/creator-analysis?shop_region=VN',['*://affiliate.tiktok.com/*']);const inspected=await chrome.tabs.sendMessage(affiliateTab.id,{action:'STONK_SYNC_PREFLIGHT',kinds:affiliateKinds,options}).catch(()=>null);Object.assign(candidates,inspected?.result||{});}
    return {ok:true,profile:accountResult,primary,selected_ids:[...requested],candidates,seller_tab_created:!!sellerTab.stonkCreated,affiliate_tab_created:!!affiliateTab?.stonkCreated};
  }
  async function selectedAdsIds(payload = {}) {
    if (Array.isArray(payload.ads_account_ids) && payload.ads_account_ids.length) return payload.ads_account_ids.map(String);
    return ((await chrome.storage.local.get(ADS_SELECTION_KEY))[ADS_SELECTION_KEY] || []).map(String);
  }
  async function latestMapTask(sellerId) {
    const all = (await chrome.storage.local.get(MAP_TASK_KEY))[MAP_TASK_KEY] || {};
    return all[String(sellerId || '')] || null;
  }
  async function rememberMapTask(sellerId, event) {
    if (!sellerId || !event?.taskId) return;
    const all = (await chrome.storage.local.get(MAP_TASK_KEY))[MAP_TASK_KEY] || {};
    all[String(sellerId)] = { taskId:String(event.taskId), fileName:event.fileName || '', updatedAt:Date.now() };
    await chrome.storage.local.set({ [MAP_TASK_KEY]:all });
  }
  function rangeFileKey(sellerId, kind, dateStart, dateEnd) { return `${sellerId || ''}|${kind || ''}|${dateStart || ''}|${dateEnd || ''}`; }
  async function cachedRangeFiles(sellerId, dateStart, dateEnd) {
    const all = (await chrome.storage.local.get(RANGE_FILE_CACHE_KEY))[RANGE_FILE_CACHE_KEY] || {};
    const output = {};
    for (const kind of ALL_KINDS) {
      const item = all[rangeFileKey(sellerId, kind, dateStart, dateEnd)];
      if (item) output[kind] = item;
    }
    return output;
  }
  async function rememberRangeFile(sellerId, options, event) {
    const dateStart = event?.dataDateStart || options?.dateStart;
    const dateEnd = event?.dataDateEnd || options?.dateEnd;
    if (!sellerId || !dateStart || !dateEnd || !event?.kind || !event?.taskId) return;
    const all = (await chrome.storage.local.get(RANGE_FILE_CACHE_KEY))[RANGE_FILE_CACHE_KEY] || {};
    // Signed/disposable download URLs must never be persisted. Resolve a fresh URL from task history.
    all[rangeFileKey(sellerId, event.kind, dateStart, dateEnd)] = { taskId:event.taskId || '', fileName:event.fileName || '', dateStart, dateEnd, savedAt:Date.now() };
    await chrome.storage.local.set({ [RANGE_FILE_CACHE_KEY]:all });
  }
  async function saveManual(manual) { await chrome.storage.local.set({ [MANUAL_KEY]:manual }); }
  async function getManual() { return (await chrome.storage.local.get(MANUAL_KEY))[MANUAL_KEY] || null; }
  function recomputeManual(manual) {
    const states=manual.states||{};
    const done=(manual.kinds||[]).filter(kind=>terminal(states[kind]?.status)).length;
    manual.progress=Math.round(done*100/Math.max(1,(manual.kinds||[]).length));
    manual.running=done!==(manual.kinds||[]).length;
    manual.completedKinds=done;
    return manual;
  }
  async function closeCreatedTabs(owner) {
    const ids=[];
    if(owner?.sellerTabCreated&&owner.sellerTabId)ids.push(owner.sellerTabId);
    if(owner?.affiliateTabCreated&&owner.affiliateTabId)ids.push(owner.affiliateTabId);
    if(ids.length){const unique=[...new Set(ids)];await chrome.tabs.remove(unique).catch(()=>{});const owned=(await chrome.storage.local.get(CREATED_TABS_KEY))[CREATED_TABS_KEY]||[];await chrome.storage.local.set({[CREATED_TABS_KEY]:owned.filter(id=>!unique.includes(id))});}
  }
  function decodedExportFileName(value, kind) {
    let name = String(value || `${kind}.xlsx`);
    try { name = decodeURIComponent(name); } catch {}
    return name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^\.+/, '').slice(0, 180) || `${kind}.xlsx`;
  }
  function manualFileName(value, kind) {
    return decodedExportFileName(value, kind);
  }
  async function validateDownloadedBlob(kind, fileName, blob, response) {
    const contentType = String(response?.headers?.get('content-type') || blob?.type || '').toLowerCase();
    if (!blob || blob.size < 32) throw new Error(`${kind}: TikTok trả file rỗng hoặc quá nhỏ`);
    const head = new Uint8Array(await blob.slice(0, 96).arrayBuffer());
    const headText = new TextDecoder('utf-8', { fatal:false }).decode(head).trim().toLowerCase();
    const name = String(fileName || '').toLowerCase();
    const looksHtmlOrJson = headText.startsWith('<!doctype') || headText.startsWith('<html') || headText.startsWith('{') || contentType.includes('text/html') || contentType.includes('application/json');
    if (looksHtmlOrJson) throw new Error(`${kind}: TikTok trả trang lỗi/JSON thay vì file dữ liệu`);
    if (name.endsWith('.xlsx') && !(head[0] === 0x50 && head[1] === 0x4b)) throw new Error(`${kind}: XLSX không hợp lệ, thiếu chữ ký PK`);
    return { contentType };
  }
  async function updateManualEvent(event) {
    const manual = await getManual();
    if (!manual?.running || !manual.kinds?.includes(event.kind) || (event.runId && event.runId!==manual.runId)) return false;
    // Orders phát "done" ngay sau download_url; download_url mới là event tải file thật.
    if (event.status === 'done') return true;
    const state = manual.states[event.kind] || {};
    if (event.status === 'download_url' && event.downloadUrl) {
      state.status = 'downloading'; state.message = 'Chrome đang tải file…';
      await saveManual(manual);
      try {
        const downloadId=await chrome.downloads.download({ url:event.downloadUrl, filename:`STONK-TikTok/${manualFileName(event.fileName, event.kind)}`, conflictAction:'uniquify', saveAs:false });
        const total = Math.max(1, Number(event.fileTotal || event.accountTotal || state.expectedFiles || 1));
        const index = Math.max(1, Number(event.fileIndex || event.accountIndex || state.startedFiles || 1));
        state.expectedFiles=total; state.startedFiles=Math.max(Number(state.startedFiles||0),index); state.completedFiles=Number(state.completedFiles||0);
        state.status='downloading'; state.message=`Chrome đang tải ${state.startedFiles}/${total} file…`;
        const tracks=(await chrome.storage.local.get(DOWNLOAD_TRACK_KEY))[DOWNLOAD_TRACK_KEY]||{};
        tracks[String(downloadId)]={runId:manual.runId,kind:event.kind,index,total,fileName:event.fileName||'',startedAt:Date.now()};
        await chrome.storage.local.set({[DOWNLOAD_TRACK_KEY]:tracks});
      } catch (error) { state.status='failed'; state.message=`Chrome không tải được: ${String(error?.message || error)}`; }
    } else if (event.status === 'failed') { state.status='failed'; state.message=event.message || 'TikTok export lỗi'; }
    else { state.status=event.status || 'running'; state.message=friendlySyncMessage(event.kind, state.status, event.message || 'Đang xử lý…'); }
    manual.states[event.kind] = state;
    recomputeManual(manual);
    await saveManual(manual);
    if(!manual.running)await closeCreatedTabs(manual);
    return true;
  }
  async function startManualExport(payload) {
    const kinds = Array.from(new Set((payload.kinds || []).filter(kind => ALL_KINDS.includes(kind))));
    if (!kinds.length) throw new Error('Chọn ít nhất một file cần tải.');
    payload.date_start=canonicalDate(payload.date_start); payload.date_end=canonicalDate(payload.date_end);
    if (payload.date_start > payload.date_end) throw new Error('Khoảng ngày không hợp lệ.');
    const maxDays=maxDaysMap(payload);
    assertDateLimits(kinds,payload.date_start,payload.date_end,maxDays);
    const appJob = await getActive();
    if (appJob && !appJob.lastError && Object.values(appJob.states || {}).some(s => !['completed','failed'].includes(s.status))) throw new Error('App đang chạy một job đồng bộ. Hãy chờ job đó xong.');
    const old = await getManual();
    if (old?.running) throw new Error('Một lượt tải file khác đang chạy.');
    const { sellerTab, accountResult, primary, apiContext } = await getSellerContext();
    const requestedAdsIds = new Set(await selectedAdsIds(payload));
    const selectedAds = (accountResult.accounts || []).filter(account => requestedAdsIds.has(String(account.aadvid)));
    const adsAccounts = selectedAds.length ? selectedAds : (primary ? [primary] : []);
    const manual = { requestId:payload.request_id,runId:payload.request_id,mode:'offline_download', kinds, states:Object.fromEntries(kinds.map(kind=>[kind,{status:'queued',message:'Chờ xử lý',expectedFiles:expectedFilesForKind(kind,payload.date_start,payload.date_end,adsAccounts,maxDays),startedFiles:0,completedFiles:0,failedFiles:0}])), startedAt:Date.now(), progress:0, running:true, shopName:accountResult.shopName || 'TikTok Shop', sellerId:accountResult.sellerId, adsAccounts,sellerTabId:sellerTab.id,sellerTabCreated:!!sellerTab.stonkCreated };
    await saveManual(manual);
    const dateStartMs=dateMs(payload.date_start), dateEndMs=dateMs(payload.date_end,true);
    const mapCache = await latestMapTask(accountResult.sellerId);
    const rangeCache = await cachedRangeFiles(accountResult.sellerId,payload.date_start,payload.date_end);
    const options={runId:manual.runId,mode:manual.mode,dateStart:payload.date_start,dateEnd:payload.date_end,dateStartMs,dateEndMs,pollIntervalSec:5,maxWaitMin:20,orderMaxWaitMin:45,adsMaxWaitMin:6,reuseExistingAds:payload.reuse_existing_ads!==false,reuseExistingFiles:true,reuseExistingByKind:payload.reuse_existing_by_kind||{},reuseExistingMap:payload.reuse_existing_map!==false,mapCachedTaskId:mapCache?.taskId || '',cachedRangeFiles:rangeCache,apiContext,adsAccounts,maxDays,max_days:maxDays};
    manual.options = options; await saveManual(manual);
    const financeKinds = kinds.filter(k=>['income','onhold'].includes(k));
    const financeTab = financeKinds.length ? await readyFinanceTab() : null;
    const groups=[
      {kinds:kinds.filter(k=>k==='orders'),tab:sellerTab},
      {kinds:kinds.filter(k=>k==='ads'),tab:sellerTab},
      {kinds:kinds.filter(k=>k==='map'),tab:sellerTab},
      {kinds:financeKinds,tab:financeTab || sellerTab},
      {kinds:kinds.filter(k=>k.startsWith('koc_')),tab:kinds.some(k=>k.startsWith('koc_'))?await readyTab('https://affiliate.tiktok.com/data/creator-analysis?shop_region=VN',['*://affiliate.tiktok.com/*']):null}
    ];
    const affiliate=groups.find(group=>group.kinds.some(k=>k.startsWith('koc_')))?.tab;
    if(affiliate?.id){manual.affiliateTabId=affiliate.id;manual.affiliateTabCreated=!!affiliate.stonkCreated;await saveManual(manual);}
    for (const group of groups) {
      if (!group.kinds.length || !group.tab?.id) continue;
      if (group.kinds[0] === 'orders') await sendExportMessage(group.tab.id,{action:'STONK_SYNC_EXPORT_ORDERS',jobId:`manual-${manual.requestId}`,options:{...options,reuseExistingFiles:options.reuseExistingByKind.orders!==false,fileType:options.orderFileType||'csv',useLatestOrderList:false,searchTab:'',sortInfo:'6',dateFilterKey:'time_order_created'}});
      else await sendExportMessage(group.tab.id,{action:'STONK_SYNC_EXPORT_KINDS',kinds:group.kinds,options});
    }
    return manual;
  }
  async function updateServerEvent(active, kind, status, message, progress = 0) {
    await api(active, `/api/tiktok-export/jobs/${active.batchId}/events`, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ token:active.jobToken,run_id:active.runId, kind, status,stage:status, message:friendlySyncMessage(kind, status, message), progress }) });
  }
  async function uploadFromTikTokTab(active, event, tabId, index, total) {
    if (!tabId) throw new Error('Không xác định được tab TikTok để tải file.');
    const uploadUrl = `${active.apiBase}/api/tiktok-export/jobs/${active.batchId}/files`;
    const result = await chrome.tabs.sendMessage(tabId, {
      action:'STONK_FETCH_AND_UPLOAD_FILE',
      downloadUrl:event.downloadUrl,
      uploadUrl,
      token:active.jobToken,
      runId:active.runId,
      kind:event.kind,
      index,
      total,
      fileName:decodedExportFileName(event.fileName, event.kind)
    });
    if (!result?.ok) throw new Error(result?.error || 'Tab TikTok không tải và upload được file.');
    return result;
  }
  async function setKind(active, kind, status, message) {
    active = await getActive() || active;
    const friendlyMessage = friendlySyncMessage(kind, status, message);
    active.states[kind] = { ...(active.states?.[kind] || {}), status, message:friendlyMessage, rawMessage:message };
    await saveActive(active);
    await updateServerEvent(active, kind, status, friendlyMessage, status === 'completed' ? 100 : 0).catch(() => {});
    const done = Object.values(active.states).filter(s => ['completed','failed'].includes(s.status)).length;
    const progress = Math.round(done * 100 / Math.max(1, active.kinds.length));
    const elapsed = Math.max(1, Math.round((Date.now() - active.startedAt) / 1000));
    const etaSeconds = progress ? Math.max(0, Math.round(elapsed * (100 - progress) / progress)) : Math.max(300, active.kinds.length * 90);
    await notify(active, { type:'STONK_SYNC_PROGRESS', kind, status, states:active.states, progress, eta_seconds:etaSeconds, message:`${done}/${active.kinds.length} file · ${friendlyMessage} · dự kiến còn ${Math.ceil(etaSeconds/60)} phút` });
    if (kind === 'ads' && ['completed','failed'].includes(status)) {
      await chrome.alarms.clear(`stonk-sync-ads-timeout-${active.batchId}`).catch(()=>{});
      await chrome.alarms.clear(`stonk-sync-ads-resume-${active.batchId}`).catch(()=>{});
    }
    if (done === active.kinds.length) {
      await chrome.alarms.clear(`stonk-sync-timeout-${active.batchId}`).catch(()=>{});
      await chrome.alarms.clear(`stonk-sync-resume-${active.batchId}`).catch(()=>{});
      const finished = await api(active, `/api/tiktok-export/jobs/${active.batchId}/finish`, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({token:active.jobToken}) }).catch(error => ({ok:false,error:String(error?.message||error)}));
      const serverStates = finished?.job?.states || {};
      const missing = ['orders','map'].filter(kind => serverStates[kind]?.status !== 'completed');
      if (!missing.length) await notify(active, { type:'STONK_SYNC_READY', batch_id:active.batchId, message:'Server đã xác nhận đủ Đơn hàng và Map SKU; App đang tự nạp dữ liệu.' });
      else await notify(active, { type:'STONK_SYNC_ERROR', message:`Server chưa nhận đủ: ${missing.join(', ')}. ${finished?.error || ''}`.trim() });
      await closeCreatedTabs(active);
      const hasFailed = Object.values(active.states || {}).some(s => s?.status === 'failed');
      if (!hasFailed) await chrome.storage.local.remove(ACTIVE_KEY);
      else {
        active.lastError = active.lastError || 'Một số file lỗi; có thể bấm Check lại từng file.';
        active.finishedWithErrorsAt = Date.now();
        await saveActive(active);
      }
    }
  }
  async function uploadEvent(active, event, senderTabId) {
    const kind = event.kind;
    if (!active.kinds.includes(kind) || !event.downloadUrl) return;
    await setKind(active, kind, 'uploading', `Đang đẩy ${kind} lên server`);
    const total = Math.max(1, Number(event.fileTotal || event.accountTotal || active.states?.[kind]?.expectedFiles || 1));
    const index = Math.max(1, Number(event.fileIndex || event.accountIndex || 1));
    let blob;
    let validation = { contentType:'' };
    let uploadedInTab = false;
    let uploadResult = null;
    let backgroundError = null;
    for (let attempt = 1; attempt <= 3 && !blob; attempt++) {
      try {
        const response = await fetch(event.downloadUrl, { credentials:'include', cache:'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const candidate = await response.blob();
        if (!candidate.size) throw new Error('file rỗng');
        validation = await validateDownloadedBlob(kind, decodedExportFileName(event.fileName, kind), candidate, response);
        blob = candidate;
      } catch (error) {
        backgroundError = error;
        if (attempt < 3) await sleep(attempt * 1200);
      }
    }
    if (!blob) {
      await updateServerEvent(active, kind, 'uploading', `${kind}: service worker không tải được (${String(backgroundError?.message||backgroundError)}), thử trong tab TikTok`, 0).catch(() => {});
      try {
        const tabResult = await uploadFromTikTokTab(active, event, senderTabId || (kind.startsWith('koc_') ? active.affiliateTabId : active.sellerTabId), index, total);
        uploadResult = tabResult.result || tabResult;
        uploadedInTab = true;
      } catch (tabError) {
        const cdn = kind === 'koc_orders' && /oecstatic\.com/i.test(String(event.downloadUrl));
        throw new Error(`${kind}: không tải được file${cdn?' từ CDN Đơn KOC':''}. Service worker: ${String(backgroundError?.message||backgroundError)}; tab TikTok: ${String(tabError?.message||tabError)}`);
      }
    }
    if (!uploadedInTab) {
      const form = new FormData(); form.set('token', active.jobToken); form.set('kind', kind); form.set('index', String(index)); form.set('total', String(total));
      form.set('run_id',active.runId||active.requestId); form.set('source_size',String(blob.size||0));
      form.set('client_content_type', validation.contentType || '');
      form.set('file', blob, decodedExportFileName(event.fileName, kind));
      uploadResult = await api(active, `/api/tiktok-export/jobs/${active.batchId}/files`, { method:'POST', body:form });
    }
    const received = Number(uploadResult?.received || 0);
    const expected = Number(uploadResult?.total || total);
    if (received >= expected) await setKind(active, kind, 'completed', `${kind} hoàn tất · ${decodedExportFileName(event.fileName,kind)} · ${Number(uploadResult?.stored_size||blob?.size||0).toLocaleString()} bytes${uploadResult?.sha256?` · SHA ${String(uploadResult.sha256).slice(0,12)}`:''}`);
    else await setKind(active, kind, 'uploading', `${kind}: server đã nhận ${received}/${expected} file`);
  }
  async function startExport(payload) {
    const existing = await getActive();
    if (existing?.requestId === payload.request_id) {
      const terminal = Object.values(existing.states||{}).filter(s=>['completed','failed'].includes(s.status)).length;
      if (terminal === existing.kinds?.length) {
        const finished = await api(existing, `/api/tiktok-export/jobs/${existing.batchId}/finish`, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({token:existing.jobToken}) }).catch(error=>({ok:false,error:String(error?.message||error)}));
        const serverStates = finished?.job?.states || {};
        const missing = ['orders','map'].filter(kind => serverStates[kind]?.status !== 'completed');
        if (!missing.length) await notify(existing, { type:'STONK_SYNC_READY', batch_id:existing.batchId, message:'Server đã xác nhận đủ Đơn hàng và Map SKU; App đang tự nạp dữ liệu.' });
        else await notify(existing, { type:'STONK_SYNC_ERROR', message:`Server chưa nhận đủ: ${missing.join(', ')}. ${finished?.error || ''}`.trim() });
      } else await notify(existing, { type:'STONK_SYNC_PROGRESS', progress:Math.round(terminal*100/Math.max(1,existing.kinds?.length||1)), message:'Đang tiếp tục job đồng bộ hiện tại…' });
      return existing;
    }
    if (existing && !existing.lastError && Object.values(existing.states || {}).some(s => !['completed','failed'].includes(s.status))) throw new Error('Một job đồng bộ khác đang chạy.');
    const auth = (await chrome.storage.local.get(AUTH_KEY))[AUTH_KEY];
    if (!auth?.token || !auth?.username) throw new Error('Chưa đăng nhập extension STONK. Hãy đăng nhập extension rồi bấm đồng bộ lại.');
    const apiBase = String(auth.syncUrl || 'https://sync.stonkagency.vn').replace(/\/$/, '');
    payload.date_start=canonicalDate(payload.date_start);payload.date_end=canonicalDate(payload.date_end);
    if (payload.date_start > payload.date_end) throw new Error('Khoảng ngày không hợp lệ.');
    const requestedKinds = Array.from(new Set((payload.kinds || ALL_KINDS).filter(kind => ALL_KINDS.includes(kind))));
    const maxDays=maxDaysMap(payload);
    assertDateLimits(requestedKinds,payload.date_start,payload.date_end,maxDays);
    // Kiểm tra Seller trước khi tạo batch để báo đúng lỗi đăng nhập và không tạo dữ liệu tạm rác.
    const sellerTab = await readyTab('https://seller-vn.tiktok.com/ads-creation/dashboard?type=product&shop_region=VN', ['*://seller-vn.tiktok.com/ads-creation/*']);
    if (sellerLoginRequired(sellerTab)) { if (sellerTab?.id) await chrome.tabs.update(sellerTab.id, {active:true}).catch(()=>{}); throw new Error(SELLER_LOGIN_MESSAGE); }
    let accountResult;
    try {
      accountResult = await sendSellerMessageResilient(sellerTab.id, { action:'STONK_SYNC_LOAD_ADS_ACCOUNTS', options:{apiContext:{}} });
    } catch (error) {
      if (sellerTab?.id) await chrome.tabs.update(sellerTab.id, {active:true}).catch(()=>{});
      // Đã đăng nhập (qua sellerLoginRequired) nhưng vẫn không nối được content script sau
      // nhiều lần inject/retry -> đây là lỗi KẾT NỐI, không phải chưa đăng nhập. Báo đúng bản chất.
      if (error?.isConnectionError) {
        throw new Error(`Không kết nối được tới tab Seller sau nhiều lần thử. Hãy để tab Seller (ads-creation) tải xong hoặc F5 tab đó rồi bấm lại. (${String(error?.message || error)})`);
      }
      throw new Error(`${SELLER_LOGIN_MESSAGE} (${String(error?.message || error)})`);
    }
    if (!accountResult?.ok) {
      if (sellerTab?.id) await chrome.tabs.update(sellerTab.id, {active:true}).catch(()=>{});
      throw new Error(`${accountResult?.error || 'Không lấy được thông tin shop'}. ${SELLER_LOGIN_MESSAGE}`);
    }
    const primary = accountResult.accounts?.find(a => a.isPrimary) || accountResult.accounts?.find(a => String(a.aadvid) === String(accountResult.primaryAdvId)) || accountResult.accounts?.[0];
    const apiContext = { oec_seller_id:accountResult.sellerId, seller_id:accountResult.sellerId, aadvid:primary?.aadvid, bc_id:accountResult.bcId };
    let created;
    try {
      created = await fetch(`${apiBase}/api/tiktok-analysis/batches`, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({ token:auth.token, request_id:payload.request_id, handoff_token:payload.handoff_token, date_start:payload.date_start, date_end:payload.date_end, kinds:payload.kinds }) });
    } catch (error) {
      throw new Error(`Không kết nối được server đồng bộ: ${String(error?.message || error)}`);
    }
    const batch = await created.json().catch(() => ({}));
    if (created.status === 404) throw new Error('Server đồng bộ chưa được cập nhật API TikTok batch. Seller đã đăng nhập; đây không phải lỗi tài khoản TikTok.');
    if (created.status === 401 || created.status === 403 || /unauthorized/i.test(String(batch.error || batch.detail || ''))) throw new Error('Phiên đăng nhập STONK đã hết hạn. Hãy đăng xuất và đăng nhập lại extension.');
    if (!created.ok || !batch.ok) throw new Error(batch.error || batch.detail || `Server không tạo được batch (HTTP ${created.status})`);
    const requestedAdsIds = new Set(await selectedAdsIds(payload));
    const selectedAds = (accountResult.accounts || []).filter(account => requestedAdsIds.has(String(account.aadvid)));
    const adsAccounts = selectedAds.length ? selectedAds : (primary ? [primary] : []);
    const active = { requestId:payload.request_id,runId:payload.request_id,mode:'app_sync', batchId:batch.job_id, jobToken:batch.job_token, apiBase, kinds:batch.kinds, states:Object.fromEntries(batch.kinds.map(k=>[k,{status:'queued',expectedFiles:expectedFilesForKind(k,payload.date_start,payload.date_end,adsAccounts,maxDays)}])), startedAt:Date.now(), lastError:'', shopName:accountResult.shopName || 'TikTok Shop', sellerId:accountResult.sellerId, adsAccounts, sellerTabId:sellerTab.id,sellerTabCreated:!!sellerTab.stonkCreated };
    await saveActive(active); await notify(active, { type:'STONK_SYNC_PROGRESS', message:`Đã đăng nhập Seller · ${accountResult.shopName || 'TikTok Shop'} · đang bắt đầu lấy file…` });
    await chrome.alarms.create(`stonk-sync-timeout-${active.batchId}`, { delayInMinutes:60 });
    if (active.kinds.includes('ads')) await chrome.alarms.create(`stonk-sync-ads-timeout-${active.batchId}`, { delayInMinutes:7 });
    const dateStartMs=dateMs(payload.date_start),dateEndMs=dateMs(payload.date_end,true);
    await api(active, `/api/tiktok-export/jobs/${active.batchId}/profile`, { method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({token:active.jobToken,shop_name:accountResult.shopName,shop_avatar:accountResult.shopAvatar,seller_id:accountResult.sellerId,primary_aadvid:primary?.aadvid}) });
    const mapCache = await latestMapTask(accountResult.sellerId);
    const rangeCache = await cachedRangeFiles(accountResult.sellerId,payload.date_start,payload.date_end);
    const options = {runId:active.runId,mode:active.mode,dateStart:payload.date_start,dateEnd:payload.date_end,dateStartMs,dateEndMs,pollIntervalSec:5,maxWaitMin:20,orderMaxWaitMin:45,adsMaxWaitMin:6,reuseExistingAds:payload.reuse_existing_ads!==false,reuseExistingFiles:true,reuseExistingByKind:payload.reuse_existing_by_kind||{},reuseExistingMap:payload.reuse_existing_map!==false,mapCachedTaskId:mapCache?.taskId || '',cachedRangeFiles:rangeCache,apiContext,adsAccounts,maxDays,max_days:maxDays };
    active.options = options;
    await saveActive(active);
    const financeKinds = active.kinds.filter(k=>['income','onhold'].includes(k));
    const financeTab = financeKinds.length ? await readyFinanceTab() : null;
    const groups = [
      { kinds:active.kinds.filter(k=>k==='orders'), tab:sellerTab },
      { kinds:active.kinds.filter(k=>k==='ads'), tab:sellerTab },
      { kinds:active.kinds.filter(k=>k==='map'), tab:sellerTab },
      { kinds:financeKinds, tab:financeTab || sellerTab },
      { kinds:active.kinds.filter(k=>k.startsWith('koc_')), tab:active.kinds.some(k=>k.startsWith('koc_'))?await readyTab('https://affiliate.tiktok.com/data/creator-analysis?shop_region=VN',['*://affiliate.tiktok.com/*']):null }
    ];
    const affiliateGroup = groups.find(g => g.kinds.some(k => k.startsWith('koc_')));
    if (affiliateGroup?.tab?.id) { active.affiliateTabId = affiliateGroup.tab.id;active.affiliateTabCreated=!!affiliateGroup.tab.stonkCreated; await saveActive(active); }
    if (active.kinds.includes('ads')) await chrome.alarms.create(`stonk-sync-ads-resume-${active.batchId}`, { delayInMinutes:1, periodInMinutes:1 });
    await chrome.alarms.create(`stonk-sync-resume-${active.batchId}`, {delayInMinutes:1,periodInMinutes:1});
    for (const group of groups) {
      if (!group.kinds.length || !group.tab?.id) continue;
      try {
        for (const kind of group.kinds) await setKind(active,kind,'exporting',`${kind}: đã gửi lệnh export vào tab TikTok`);
        if (group.kinds[0] === 'orders') await sendExportMessage(group.tab.id,{action:'STONK_SYNC_EXPORT_ORDERS',jobId:`sync-${active.batchId}`,options:{...options,reuseExistingFiles:options.reuseExistingByKind.orders!==false,fileType:options.orderFileType||'csv',useLatestOrderList:false,searchTab:'',sortInfo:'6',dateFilterKey:'time_order_created'}});
        else await sendExportMessage(group.tab.id,{action:'STONK_SYNC_EXPORT_KINDS',kinds:group.kinds,options});
      } catch (error) {
        for (const kind of group.kinds) await setKind(active,kind,'failed',`${kind}: không gửi được lệnh vào tab TikTok (${String(error?.message || error)})`);
      }
    }
  }
  async function recheckKind(requestId, kind) {
    if (!ALL_KINDS.includes(kind)) throw new Error('Loại file không hợp lệ.');
    const active = await getActive();
    if (!active?.batchId || (requestId && active.requestId !== requestId)) throw new Error('Không còn job đồng bộ đang giữ để check lại. Hãy bấm đồng bộ lại nếu job đã kết thúc quá lâu.');
    if (!active.kinds?.includes(kind)) throw new Error(`${kind} không thuộc job hiện tại.`);
    if (active.states?.[kind]?.status === 'completed') {
      await notify(active,{type:'STONK_SYNC_PROGRESS',kind,status:'completed',states:active.states,message:`${kindLabel(kind)} đã xong.`});
      return {ok:true,skipped:true};
    }
    const cached=await cachedRangeFiles(active.sellerId,active.options?.dateStart,active.options?.dateEnd);
    active.options={...(active.options||{}),cachedRangeFiles:cached,reuseExistingFiles:true,checkOnly:kind==='orders'};
    active.lastError = '';
    await saveActive(active);
    await setKind(active,kind,'retrying',`${kind}: đang check lại lịch sử file TikTok`);
    const sellerKinds=kind.startsWith('koc_')?[]:[kind];
    const affiliateKinds=kind.startsWith('koc_')?[kind]:[];
    if(sellerKinds.length){
      const tab=await readyTab(kind==='ads'?'https://seller-vn.tiktok.com/ads-creation/dashboard?type=product&shop_region=VN':'https://seller-vn.tiktok.com/order?shop_region=VN',['*://seller-vn.tiktok.com/*']);
      active.sellerTabId=tab.id;active.sellerTabCreated=!!tab.stonkCreated;await saveActive(active);
      if(kind==='orders') await sendExportMessage(tab.id,{action:'STONK_SYNC_EXPORT_ORDERS',jobId:`recheck-${active.batchId}-${Date.now()}`,options:{...(active.options||{}),fileType:active.options?.orderFileType||'csv',searchTab:'',sortInfo:'6',dateFilterKey:'time_order_created',checkOnly:true}});
      else await sendExportMessage(tab.id,{action:'STONK_SYNC_EXPORT_KINDS',kinds:sellerKinds,options:active.options||{}});
    }
    if(affiliateKinds.length){
      const tab=await readyTab('https://affiliate.tiktok.com/data/creator-analysis?shop_region=VN',['*://affiliate.tiktok.com/*']);
      active.affiliateTabId=tab.id;active.affiliateTabCreated=!!tab.stonkCreated;await saveActive(active);
      await sendExportMessage(tab.id,{action:'STONK_SYNC_EXPORT_KINDS',kinds:affiliateKinds,options:active.options||{}});
    }
    return {ok:true};
  }
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.action === 'STONK_APP_SYNC_START') {
      startExport(message.payload).then(()=>sendResponse({ok:true})).catch(async error=>{ const active=await getActive(); const errorMessage=String(error?.message||error); if(active){ active.lastError=errorMessage; await saveActive(active); await notify(active,{type:'STONK_SYNC_ERROR',message:errorMessage}); } sendResponse({ok:false,error:errorMessage}); }); return true;
    }
    if (message?.action === 'STONK_MANUAL_FILE_EXPORT_START') {
      startManualExport(message.payload || {}).then(manual=>sendResponse({ok:true,request_id:manual.requestId})).catch(error=>sendResponse({ok:false,error:String(error?.message||error)})); return true;
    }
    if (message?.action === 'STONK_LOAD_SELLER_PROFILE') {
      Promise.all([getSellerContext(),chrome.storage.local.get(ADS_SELECTION_KEY)]).then(([{accountResult},stored])=>sendResponse({ok:true,profile:accountResult,selected_ids:stored[ADS_SELECTION_KEY]||[]})).catch(error=>sendResponse({ok:false,error:String(error?.message||error)})); return true;
    }
    if(message?.action==='STONK_SYNC_PREFLIGHT_START'){
      preflight(message.payload||{}).then(sendResponse).catch(error=>sendResponse({ok:false,error:String(error?.message||error)}));return true;
    }
    if(message?.action==='STONK_APP_SYNC_RECHECK_KIND'){
      recheckKind(message.request_id||'',message.kind||'').then(sendResponse).catch(error=>sendResponse({ok:false,error:String(error?.message||error)}));return true;
    }
    if (message?.action === 'STONK_SET_ADS_SELECTION') {
      chrome.storage.local.set({[ADS_SELECTION_KEY]:(message.ids||[]).map(String)}).then(()=>sendResponse({ok:true})).catch(error=>sendResponse({ok:false,error:String(error?.message||error)})); return true;
    }
    if (message?.action === 'STONK_SYNC_PAGE_EVENT') {
      const handlePageEvent=async()=>{
        const event=message.event||{};
        const manual=await getManual();
        let active=await getActive();
        const owner=manual?.running&&(!event.runId||event.runId===manual.runId)?manual:active;
        if(!owner||event.runId&&event.runId!==owner.runId)return;
        if(active&&owner===active){
          active.lastEventAt=active.lastEventAt||{};
          active.lastEventAt[event.kind]=Date.now();
          await saveActive(active);
        }
        const sellerId=owner?.sellerId;
        if(event.kind==='map'&&event.taskId) await rememberMapTask(sellerId,event);
        if(event.taskId) await rememberRangeFile(sellerId,owner?.options,event);
        if(await updateManualEvent(event))return;
        if(event.status==='done')return;
        active=await getActive();
        if(!active||event.runId&&event.runId!==active.runId||!active.kinds.includes(event.kind)||terminal(active.states?.[event.kind]?.status))return;
        if(event.status==='download_url') {
          await uploadEvent(active,event,sender?.tab?.id);
        } else if(event.status==='failed') {
          await setKind(active,event.kind,'failed',event.message||'TikTok export lỗi');
        } else {
          const status=event.status||'running';
          const friendlyMessage = friendlySyncMessage(event.kind, status, event.message || 'Đang xử lý');
          active.states[event.kind]={...(active.states?.[event.kind]||{}),status,message:friendlyMessage,rawMessage:event.message||''};
          await saveActive(active);
          await updateServerEvent(active,event.kind,status,friendlyMessage,0).catch(()=>{});
          const done=Object.values(active.states||{}).filter(s=>['completed','failed'].includes(s.status)).length;
          const progress=Math.round(done*100/Math.max(1,active.kinds.length));
          await notify(active,{type:'STONK_SYNC_PROGRESS',kind:event.kind,status,states:active.states,progress,message:friendlyMessage});
        }
      };
      pageEventQueue=pageEventQueue.then(handlePageEvent,handlePageEvent).catch(async error=>{ const manual=await getManual(); if(manual?.running&&message.event?.kind){ manual.states[message.event.kind]={...(manual.states[message.event.kind]||{}),status:'failed',message:String(error?.message||error)}; recomputeManual(manual);await saveManual(manual);if(!manual.running)await closeCreatedTabs(manual);return; } const active=await getActive(); if(active&&message.event?.kind&&!terminal(active.states?.[message.event.kind]?.status)) await setKind(active,message.event.kind,'failed',String(error?.message||error)); });
      // Keep the MV3 worker alive until this event (including a large upload) is fully handled.
      pageEventQueue.then(()=>sendResponse({ok:true})); return true;
    }
  });
  chrome.downloads.onChanged.addListener(delta=>{(async()=>{
    if(!delta?.id||!delta.state?.current)return;
    const tracks=(await chrome.storage.local.get(DOWNLOAD_TRACK_KEY))[DOWNLOAD_TRACK_KEY]||{};
    const track=tracks[String(delta.id)];if(!track)return;
    if(!['complete','interrupted'].includes(delta.state.current))return;
    const manual=await getManual();delete tracks[String(delta.id)];await chrome.storage.local.set({[DOWNLOAD_TRACK_KEY]:tracks});
    if(!manual||manual.runId!==track.runId)return;
    const state=manual.states?.[track.kind]||{};
    if(delta.state.current==='complete')state.completedFiles=Number(state.completedFiles||0)+1;
    else state.failedFiles=Number(state.failedFiles||0)+1;
    const terminalFiles=Number(state.completedFiles||0)+Number(state.failedFiles||0),expected=Math.max(1,Number(state.expectedFiles||track.total||1));
    if(terminalFiles>=expected){state.status=state.failedFiles?'failed':'completed';state.message=state.failedFiles?`Tải lỗi ${state.failedFiles}/${expected} file.`:`Chrome đã tải xong ${state.completedFiles}/${expected} file.`;}
    else{state.status='downloading';state.message=`Đã xong ${terminalFiles}/${expected} file.`;}
    manual.states[track.kind]=state;recomputeManual(manual);await saveManual(manual);if(!manual.running)await closeCreatedTabs(manual);
  })().catch(()=>{});});
  chrome.alarms.onAlarm.addListener(alarm => {
    (async()=>{
      const active=await getActive(); if(!active?.batchId || !alarm.name.endsWith(active.batchId))return;
      if(alarm.name.startsWith('stonk-sync-ads-timeout-') && active.states?.ads && !['completed','failed'].includes(active.states.ads.status)) {
        await setKind(active,'ads','failed','Ads quá 7 phút chưa tải được; job tiếp tục với các file còn lại.'); return;
      }
      if(alarm.name.startsWith('stonk-sync-ads-resume-') && active.states?.ads && !['completed','failed','uploading'].includes(active.states.ads.status)) {
        const tab = await readyTab('https://seller-vn.tiktok.com/ads-creation/dashboard?type=product&shop_region=VN', ['*://seller-vn.tiktok.com/ads-creation/*']);
        active.sellerTabId = tab.id; await saveActive(active);
        await sendExportMessage(tab.id,{action:'STONK_SYNC_EXPORT_KINDS',kinds:['ads'],options:{...(active.options||{}),reuseExistingAds:true}}).catch(async error=>setKind(active,'ads','failed',`ads: không gửi lại được lệnh export (${String(error?.message||error)})`));
        return;
      }
      if(alarm.name.startsWith('stonk-sync-resume-')){
        const stale=active.kinds.filter(kind=>kind!=='ads'&&!terminal(active.states?.[kind]?.status)&&active.states?.[kind]?.status!=='uploading'&&Date.now()-Number(active.lastEventAt?.[kind]||active.startedAt)>90000);
        if(!stale.length)return;
        const cached=await cachedRangeFiles(active.sellerId,active.options?.dateStart,active.options?.dateEnd);active.options={...(active.options||{}),cachedRangeFiles:cached};await saveActive(active);
        const sellerKinds=stale.filter(kind=>!kind.startsWith('koc_')),affiliateKinds=stale.filter(kind=>kind.startsWith('koc_'));
        if(sellerKinds.length){const tab=await readyTab('https://seller-vn.tiktok.com/ads-creation/dashboard?type=product&shop_region=VN',['*://seller-vn.tiktok.com/*']);active.sellerTabId=tab.id;active.sellerTabCreated=!!tab.stonkCreated;const orders=sellerKinds.filter(kind=>kind==='orders'),ads=sellerKinds.filter(kind=>kind==='ads'),others=sellerKinds.filter(kind=>!['orders','ads'].includes(kind));if(orders.length)await sendExportMessage(tab.id,{action:'STONK_SYNC_EXPORT_ORDERS',jobId:`sync-${active.batchId}`,options:{...(active.options||{}),fileType:active.options?.orderFileType||'csv',searchTab:'',sortInfo:'6',dateFilterKey:'time_order_created'}}).catch(async error=>{for(const kind of orders)await setKind(active,kind,'failed',`${kind}: không gửi lại được lệnh export (${String(error?.message||error)})`);});if(ads.length)await sendExportMessage(tab.id,{action:'STONK_SYNC_EXPORT_KINDS',kinds:ads,options:active.options||{}}).catch(async error=>{for(const kind of ads)await setKind(active,kind,'failed',`${kind}: không gửi lại được lệnh export (${String(error?.message||error)})`);});if(others.length)await sendExportMessage(tab.id,{action:'STONK_SYNC_EXPORT_KINDS',kinds:others,options:active.options||{}}).catch(async error=>{for(const kind of others)await setKind(active,kind,'failed',`${kind}: không gửi lại được lệnh export (${String(error?.message||error)})`);});}
        if(affiliateKinds.length){const tab=await readyTab('https://affiliate.tiktok.com/data/creator-analysis?shop_region=VN',['*://affiliate.tiktok.com/*']);active.affiliateTabId=tab.id;active.affiliateTabCreated=!!tab.stonkCreated;await sendExportMessage(tab.id,{action:'STONK_SYNC_EXPORT_KINDS',kinds:affiliateKinds,options:active.options||{}}).catch(async error=>{for(const kind of affiliateKinds)await setKind(active,kind,'failed',`${kind}: không gửi lại được lệnh KOC (${String(error?.message||error)})`);});}
        await saveActive(active);return;
      }
      if(alarm.name.startsWith('stonk-sync-timeout-')) {
        for(const kind of active.kinds){ const latest=await getActive(); if(!['completed','failed'].includes(latest.states?.[kind]?.status)) await setKind(latest,kind,'failed',`${kind} quá thời gian chờ.`); }
      }
    })().catch(()=>{});
  });
})();
