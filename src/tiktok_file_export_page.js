(function stonkTikTokApiCapture() {
  if (window.__STONK_TIKTOK_API_CAPTURE_INSTALLED__) return;
  window.__STONK_TIKTOK_API_CAPTURE_INSTALLED__ = true;

  const CONTROL_EVENT = "STONK_API_CAPTURE_CONTROL";
  const RECORD_EVENT = "STONK_API_CAPTURE_RECORD";
  const ORDER_EXPORT_START_EVENT = "STONK_API_ORDER_EXPORT_START";
  const ORDER_EXPORT_EVENT = "STONK_API_ORDER_EXPORT_EVENT";
  const FILE_EXPORT_START_EVENT = "STONK_API_FILE_EXPORT_START";
  const FILE_EXPORT_EVENT = "STONK_API_FILE_EXPORT_EVENT";
  const ADS_ACCOUNTS_LOAD_EVENT = "STONK_API_ADS_ACCOUNTS_LOAD";
  const ADS_ACCOUNTS_RESULT_EVENT = "STONK_API_ADS_ACCOUNTS_RESULT";
  const PREFLIGHT_EVENT = "STONK_API_PREFLIGHT_EVENT";
  const PREFLIGHT_RESULT_EVENT = "STONK_API_PREFLIGHT_RESULT";
  const DEFAULT_BODY_CHARS = 8000;
  const STATIC_EXTENSIONS = /\.(png|jpg|jpeg|gif|webp|svg|ico|css|woff2?|ttf|eot|mp4|webm|map)$/i;
  const API_PATH_PATTERN = /\/(api|aweme|oec_ads|promotion|insights|streamer_desktop|webcast)\//i;
  const NOISE_PATTERN = /(mcs-[^.]+\.tiktokv\.com\/v1\/list|mon\.tiktokv\.com\/monitor_browser|slardar|\/collect\/batch|libraweb\.tiktok\.com|mssdk-[^.]+\.tiktok\.com\/web\/report)/i;
  const SECRET_KEY_PATTERN = /(authorization|cookie|token|secret|password|passwd|session|csrf|xsrf|ms[_-]?token|sid|jwt|bearer|signature|sign)/i;
  const URL_SECRET_PARAM_PATTERN = /([?&#](?:access_token|auth|authorization|bearer|csrf|jwt|msToken|ms_token|session|sid|sign|signature|token|x-csrf-token|xsrf)=)[^&#\s"']+/gi;
  const ENCODED_URL_SECRET_PARAM_PATTERN = /(%26|%3F|%23)(access_token|auth|authorization|bearer|csrf|jwt|msToken|ms_token|session|sid|sign|signature|token|x-csrf-token|xsrf)(%3D)[^%&#\s"']+/gi;
  const JSON_ESCAPED_URL_SECRET_PARAM_PATTERN = /(\\u0026|\\u003f|\\u0023)(access_token|auth|authorization|bearer|csrf|jwt|msToken|ms_token|session|sid|sign|signature|token|x-csrf-token|xsrf)(=)[^\\\s"']+/gi;

  let settings = {
    enabled: false,
    captureResponses: true,
    captureAllTikTokRequests: false,
    maxRecords: 1500,
    bodyPreviewChars: DEFAULT_BODY_CHARS,
    maxArrayItems: 300,
    maxObjectDepth: 12
  };
  let latestSellerApiSearch = "";
  let latestOrderListPayload = null;
  let activeOrderExportJobId = null;
  const activeFileExportKinds = new Set();
  const activeRunMetaByKind = new Map();

  function nowIso() {
    return new Date().toISOString();
  }

  function sleep(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }

  function bodyPreviewLimit() {
    return Math.min(100000, Math.max(1200, Number(settings.bodyPreviewChars) || DEFAULT_BODY_CHARS));
  }

  function truncate(value, maxLength = bodyPreviewLimit()) {
    if (typeof value !== "string") return value;
    if (value.length <= maxLength) return value;
    return `${value.slice(0, maxLength)}...[truncated:${value.length}]`;
  }

  function redactEmbeddedSecrets(value) {
    if (typeof value !== "string") return value;
    return value
      .replace(URL_SECRET_PARAM_PATTERN, "$1[redacted]")
      .replace(ENCODED_URL_SECRET_PARAM_PATTERN, "$1$2$3%5Bredacted%5D")
      .replace(JSON_ESCAPED_URL_SECRET_PARAM_PATTERN, "$1$2$3[redacted]");
  }

  function safeJsonParse(text) {
    if (typeof text !== "string") return null;
    const trimmed = text.trim();
    if (!trimmed) return null;
    if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
    try {
      return JSON.parse(trimmed);
    } catch {
      return null;
    }
  }

  function rememberSellerApiUrl(url) {
    try {
      const parsed = new URL(url, window.location.href);
      if (!parsed.hostname.includes("seller-vn.tiktok.com")) return;
      if (!parsed.pathname.startsWith("/api/")) return;
      latestSellerApiSearch = parsed.search || latestSellerApiSearch;
    } catch {
      // Ignore invalid/relative URLs that cannot be resolved.
    }
  }

  function rememberOrderListPayload(url, method, bodyInfo) {
    try {
      const parsedUrl = new URL(url, window.location.href);
      if (!parsedUrl.hostname.includes("seller-vn.tiktok.com")) return;
      if (parsedUrl.pathname !== "/api/fulfillment/order/list") return;
      if (String(method || "GET").toUpperCase() !== "POST") return;
      const body = bodyInfo?.bodyParsed;
      if (!body || typeof body !== "object" || Array.isArray(body)) return;
      if (!body.search_condition || typeof body.search_condition !== "object") return;
      latestOrderListPayload = {
        search_condition: body.search_condition,
        sort_info: body.sort_info || "",
        capturedAt: nowIso()
      };
      emitOrderExport({
        status: "filter_captured",
        message: "Đã ghi nhận filter order/list hiện tại từ Seller UI.",
        fileName: "",
        taskId: ""
      });
    } catch {
      // Ignore non-URL requests.
    }
  }

  function mapUrlTabToOrderCondition() {
    const current = new URL(window.location.href);
    const tab = current.searchParams.get("tab") || "";
    const selectedSort = current.searchParams.get("selected_sort") || "";
    const urgencyValues = current.searchParams.getAll("urgency[]").filter(Boolean);

    const conditionList = {};
    if (tab === "all") {
      conditionList.search_tab = { value: ["102"] };
    } else if (tab === "to_ship") {
      conditionList.search_tab = { value: ["101"] };
      conditionList.order_status = { value: ["1"] };
    }
    if (urgencyValues.length) {
      conditionList.urgency = { value: urgencyValues };
    }
    return {
      search_condition: { condition_list: conditionList },
      sort_info: selectedSort || (tab === "all" ? "6" : "1")
    };
  }

  function buildSellerApiUrl(path) {
    const url = new URL(path, window.location.origin);
    if (latestSellerApiSearch) {
      url.search = latestSellerApiSearch;
      return url.toString();
    }

    const current = new URL(window.location.href);
    const passThrough = [
      "locale",
      "language",
      "lang",
      "oec_seller_id",
      "seller_id",
      "shop_region"
    ];
    for (const key of passThrough) {
      const value = current.searchParams.get(key);
      if (value && !url.searchParams.has(key)) {
        if (key === "lang") {
          url.searchParams.set("locale", value);
          url.searchParams.set("language", value);
        } else {
          url.searchParams.set(key, value);
        }
      }
    }
    return url.toString();
  }

  function splitValues(value) {
    return String(value || "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function mergeConditionList(base, extra) {
    if (!extra || typeof extra !== "object" || Array.isArray(extra)) return base;
    if (extra.search_condition?.condition_list && typeof extra.search_condition.condition_list === "object") {
      return { ...base, ...extra.search_condition.condition_list };
    }
    if (extra.condition_list && typeof extra.condition_list === "object") {
      return { ...base, ...extra.condition_list };
    }
    return { ...base, ...extra };
  }

  function dateFilterCondition(options) {
    const key = options.dateFilterKey || "time_order_created";
    const start = String(options.dateStartMs || "").trim();
    const end = String(options.dateEndMs || "").trim();
    if (!start && !end) return {};
    if (!/^\d{10,}$/.test(start) || !/^\d{10,}$/.test(end)) {
      throw new Error("Khoảng ngày không hợp lệ. Cần đủ Từ ngày và Đến ngày.");
    }
    return {
      [key]: {
        value: [start, end]
      }
    };
  }

  function makeOrderExportPayload(options) {
    const fileExt = options.fileType === "csv" ? "csv" : "xlsx";
    const fileType = fileExt === "csv" ? 2 : 1;
    const stamp = new Date();
    const pad = value => String(value).padStart(2, "0");
    const readableName = options.fileName || `Tất cả đơn hàng-${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())}-${pad(stamp.getHours())}-${pad(stamp.getMinutes())}.${fileExt}`;
    const conditionList = {};
    const useLatest = options.useLatestOrderList !== false;
    const latestPayload = useLatest && latestOrderListPayload?.search_condition
      ? latestOrderListPayload
      : null;
    const urlPayload = useLatest && !latestPayload ? mapUrlTabToOrderCondition() : null;
    const searchTabs = splitValues(options.searchTab || "");
    const orderStatuses = splitValues(options.orderStatus || "");

    if (orderStatuses.length) conditionList.order_status = { value: orderStatuses };
    if (searchTabs.length) conditionList.search_tab = { value: searchTabs };
    Object.assign(conditionList, dateFilterCondition(options));

    let extraCondition = null;
    if (options.extraConditionJson) {
      extraCondition = safeJsonParse(options.extraConditionJson);
      if (!extraCondition) throw new Error("Extra condition JSON không hợp lệ.");
    } else if (options.extraCondition && typeof options.extraCondition === "object") {
      extraCondition = options.extraCondition;
    }

    return {
      file_name: encodeURIComponent(readableName),
      file_type: fileType,
      search_condition: {
        condition_list: mergeConditionList({
          ...((latestPayload?.search_condition?.condition_list) || (urlPayload?.search_condition?.condition_list) || {}),
          ...conditionList
        }, extraCondition)
      },
      sort_info: String(options.sortInfo || latestPayload?.sort_info || urlPayload?.sort_info || "1")
    };
  }

  function emitOrderExport(event) {
    window.postMessage(
      {
        type: ORDER_EXPORT_EVENT,
        event: {
          at: nowIso(),
          runId: event.runId || event.jobId || "",
          mode: event.mode || "",
          ...event
        }
      },
      window.location.origin
    );
  }

  async function postSellerJson(path, body) {
    const response = await window.fetch(buildSellerApiUrl(path), {
      method: "POST",
      credentials: "include",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify(body || {})
    });
    const text = await response.text();
    const parsed = safeJsonParse(text);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${truncate(text, 260)}`);
    }
    if (!parsed) {
      throw new Error(`Response không phải JSON: ${truncate(text, 260)}`);
    }
    if (parsed.code !== 0) {
      throw new Error(parsed.message || `TikTok code ${parsed.code}`);
    }
    return parsed;
  }

  function findExportRecord(records, taskId) {
    if (!Array.isArray(records)) return null;
    return records.find((record) => String(record.export_task_id || "") === String(taskId)) || null;
  }

  function fileRangeMatches(item, dateStart, dateEnd) {
    const desired = `${dateStart}~${dateEnd}`;
    const decodePeriodDate = value => {
      const match = String(value || "").match(/^(\d{4,6})[/-](\d{1,2})[/-](\d{1,2})$/);
      if (!match) return String(value || "");
      const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
      if (year <= 9999) return `${String(year).padStart(4,"0")}-${String(month).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
      // TikTok settlement history sometimes formats a millisecond timestamp as
      // seconds, producing years such as 58422. Dividing that UTC instant by
      // 1000 reconstructs the original date range.
      const decoded = new Date(Date.UTC(year, month - 1, day) / 1000);
      return Number.isNaN(decoded.getTime()) ? String(value || "") : decoded.toISOString().slice(0, 10);
    };
    const periodRange = item?.period?.begin_date && item?.period?.end_date
      ? `${decodePeriodDate(item.period.begin_date)}~${decodePeriodDate(item.period.end_date)}` : "";
    if (periodRange === desired) return true;
    const values = [item?.file_name, item?.filename, item?.name]
      .filter(Boolean).map(String);
    const iso = value => `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
    for (const value of values) {
      const normalized = value.replaceAll("/", "-");
      const dashed = normalized.match(/(\d{4}-\d{2}-\d{2})\s*(?:~|–|—|\s+-\s+)\s*(\d{4}-\d{2}-\d{2})/);
      if (dashed && `${dashed[1]}~${dashed[2]}` === desired) return true;
      const tightDashed = normalized.match(/(\d{4}-\d{2}-\d{2})-(\d{4}-\d{2}-\d{2})/);
      if (tightDashed && `${tightDashed[1]}~${tightDashed[2]}` === desired) return true;
      const compact = normalized.match(/(?:^|\D)(\d{8})\s*(?:~|–|—|-)+\s*(\d{8})(?:\D|$)/);
      if (compact && `${iso(compact[1])}~${iso(compact[2])}` === desired) return true;
    }
    return false;
  }

  function addIsoDays(value, days) {
    const date = parseLocalDate(value);
    date.setDate(date.getDate() + Number(days || 0));
    return formatLocalDate(date);
  }

  function compactDateToIso(value) {
    const text = String(value || "").trim();
    const match = text.match(/^(\d{4})(\d{2})(\d{2})$/);
    return match ? `${match[1]}-${match[2]}-${match[3]}` : "";
  }

  function minIsoDate(a, b) {
    if (!a) return b || "";
    if (!b) return a || "";
    return parseLocalDate(a) <= parseLocalDate(b) ? a : b;
  }

  function kocFileRangeMatches(item, dateStart, apiDateEnd, dataDateEnd) {
    if (fileRangeMatches(item, dateStart, apiDateEnd)) return true;
    if (dataDateEnd && fileRangeMatches(item, dateStart, dataDateEnd)) return true;
    const candidates = [apiDateEnd, dataDateEnd].filter(Boolean);
    for (const endValue of candidates) {
      try {
        const previousDay = addIsoDays(endValue, -1);
        if (fileRangeMatches(item, dateStart, previousDay)) return true;
      } catch {
        // Keep exact matcher behavior if the date is malformed.
      }
    }
    // TikTok Affiliate sometimes creates creator/video files with an available-data
    // end date earlier than the requested end. Accept a contained range instead of
    // failing the whole sync when the file name is clearly for the requested window.
    try {
      const text = `${item?.file_name || ""} ${item?.name || ""}`;
      const m = text.match(/(20\d{2})[-_/]?(\d{2})[-_/]?(\d{2})\D+(20\d{2})[-_/]?(\d{2})[-_/]?(\d{2})/);
      if (m) {
        const fileStart = `${m[1]}-${m[2]}-${m[3]}`;
        const fileEnd = `${m[4]}-${m[5]}-${m[6]}`;
        const maxEnd = maxIsoDate(apiDateEnd, dataDateEnd || apiDateEnd);
        if (fileStart === dateStart && (!maxEnd || fileEnd <= maxEnd) && fileEnd >= dateStart) return true;
        if (fileStart >= dateStart && (!maxEnd || fileEnd <= maxEnd) && fileEnd >= dateStart) return true;
      }
    } catch {
      // Non-fatal range fallback.
    }
    return false;
  }

  function affiliateDownloadParams(options = {}, extraParams = {}) {
    return {
      user_language: options.apiContext?.user_language || options.apiContext?.language || "vi-VN",
      language: options.apiContext?.language || "vi-VN",
      aid: 4331,
      shop_region: options.apiContext?.shop_region || "VN",
      app_name: "i18n_ecom_alliance",
      platform_data_source: "shop",
      ...extraParams
    };
  }

  async function runOrderExport(jobId, options = {}) {
    if (activeOrderExportJobId) {
      throw new Error(`Đang chạy job khác: ${activeOrderExportJobId}`);
    }
    activeOrderExportJobId = jobId;
    const pollMs = Math.max(2000, Number(options.pollMs || options.pollIntervalSec * 1000 || 5000));
    const maxWaitMs = Math.max(60_000, Number(options.maxWaitMs || options.orderMaxWaitMin * 60_000 || options.maxWaitMin * 60_000 || 45 * 60_000));
    const startedAt = Date.now();

    try {
      emitOrderExport({
        jobId,
        runId: options.runId || jobId,
        mode: options.mode || "",
        status: "exporting",
        message: "Đang tạo export đơn hàng..."
      });

      const payload = makeOrderExportPayload({ ...options, searchTab: "", orderStatus: "", useLatestOrderList: false });
      let resumeTaskId="";
      if (options.reuseExistingFiles !== false) {
        const existingRes = await postSellerJson("/api/fulfillment/order/export_record/get", {});
        const cachedTaskId=options.cachedRangeFiles?.orders?.taskId;
        const existing = (existingRes.data?.export_records || []).find((record) => record?.file_key && cachedTaskId && String(record.export_task_id)===String(cachedTaskId)) || (existingRes.data?.export_records || []).find((record) => record?.file_key && fileRangeMatches(record, options.dateStart, options.dateEnd));
        if (existing) {
          const downloadRes = await postSellerJson("/api/fulfillment/order/download", { export_task_id: existing.export_task_id, file_key: existing.file_key });
          const downloadUrl = downloadRes.data?.download_url;
          if (!downloadUrl) throw new Error("File Đơn hàng cũ không trả download_url.");
          emitOrderExport({ jobId,runId:options.runId||jobId,mode:options.mode||"",status:"download_url", taskId:existing.export_task_id, fileName:existing.file_name || payload.file_name, downloadUrl,dataDateStart:options.dateStart,dataDateEnd:options.dateEnd,message:`Dùng file Đơn hàng đã có đúng ${options.dateStart} - ${options.dateEnd}.` });
          emitOrderExport({ jobId, status:"done", taskId:existing.export_task_id, fileName:existing.file_name || payload.file_name, message:"Đơn hàng hoàn tất từ lịch sử export." });
          return;
        }
        const pendingCached=(existingRes.data?.export_records||[]).find(record=>cachedTaskId&&String(record.export_task_id)===String(cachedTaskId));
        if(pendingCached)resumeTaskId=String(pendingCached.export_task_id);
      }
      if (options.checkOnly && !resumeTaskId) {
        throw new Error("Chưa thấy file Đơn hàng sẵn sàng trong lịch sử TikTok. Nếu TikTok vẫn đang tạo file, đợi thêm rồi bấm Check lại.");
      }
      const exportRes = resumeTaskId?{data:{export_task_id:resumeTaskId}}:await postSellerJson("/api/fulfillment/order/export", payload);
      const taskId = exportRes.data?.export_task_id || exportRes.data?.file_key;
      if (!taskId) throw new Error("TikTok không trả export_task_id.");

      emitOrderExport({
        jobId,
        runId: options.runId || jobId,
        mode: options.mode || "",
        status: "waiting_file",
        taskId,
        fileName: payload.file_name,
        message: `${resumeTaskId?'Tiếp tục':'Đã tạo'} task ${taskId}. Đang chờ TikTok tạo file...`
      });

      let readyRecord = null;
      let attempt = 0;
      while (Date.now() - startedAt < maxWaitMs) {
        attempt += 1;
        await sleep(attempt === 1 ? Math.min(1200, pollMs) : pollMs);
        const recordRes = await postSellerJson("/api/fulfillment/order/export_record/get", {});
        const records = recordRes.data?.export_records || [];
        const record = findExportRecord(records, taskId);
        const fileKey = record?.file_key;
        emitOrderExport({
          jobId,
          runId: options.runId || jobId,
          mode: options.mode || "",
          status: "waiting_file",
          taskId,
          fileName: record?.file_name || payload.file_name,
          message: fileKey
            ? `File đã sẵn sàng sau ${attempt} lần poll.`
            : `Đang chờ file... poll ${attempt}, records=${records.length}`
        });
        if (record && fileKey) {
          readyRecord = record;
          break;
        }
      }

      if (!readyRecord?.file_key) {
        const finalRes = await postSellerJson("/api/fulfillment/order/export_record/get", {}).catch(() => null);
        const finalRecords = finalRes?.data?.export_records || [];
        const rescueRecord = finalRecords.find((record) => record?.file_key && fileRangeMatches(record, options.dateStart, options.dateEnd));
        if (rescueRecord?.file_key) {
          readyRecord = rescueRecord;
          emitOrderExport({
            jobId,
            runId: options.runId || jobId,
            mode: options.mode || "",
            status: "waiting_file",
            taskId: rescueRecord.export_task_id || taskId,
            fileName: rescueRecord.file_name || payload.file_name,
            message: "Tìm thấy file Đơn hàng trong lịch sử sau khi chờ lâu; tiếp tục tải file."
          });
        }
      }

      if (!readyRecord?.file_key) {
        throw new Error(`Đơn hàng quá lâu chưa sẵn sàng sau ${Math.round(maxWaitMs / 60_000)} phút. TikTok có thể vẫn đang tạo file; bấm đồng bộ lại để dùng file vừa tạo trong lịch sử.`);
      }

      const downloadRes = await postSellerJson("/api/fulfillment/order/download", {
        export_task_id: readyRecord.export_task_id,
        file_key: readyRecord.file_key
      });
      const downloadUrl = downloadRes.data?.download_url;
      if (!downloadUrl) throw new Error("TikTok không trả download_url.");

      emitOrderExport({
        jobId,
        runId: options.runId || jobId,
        mode: options.mode || "",
        status: "download_url",
        taskId,
        fileName: readyRecord.file_name || payload.file_name,
        downloadUrl,
        message: "Đã có download_url, chuyển sang Chrome Downloads."
      });
      emitOrderExport({
        jobId,
        runId: options.runId || jobId,
        mode: options.mode || "",
        status: "done",
        taskId,
        fileName: readyRecord.file_name || payload.file_name,
        message: "Export đơn hàng hoàn tất."
      });
    } catch (error) {
      emitOrderExport({
        jobId,
        runId: options.runId || jobId,
        mode: options.mode || "",
        status: "failed",
        message: String(error?.message || error)
      });
    } finally {
      activeOrderExportJobId = null;
    }
  }

  function emitFileExport(event) {
    const meta = activeRunMetaByKind.get(event.kind) || {};
    const fileIndex = event.fileIndex || event.accountIndex || meta.fileIndex || 1;
    const fileTotal = event.fileTotal || event.accountTotal || meta.fileTotal || 1;
    window.postMessage({
      type: FILE_EXPORT_EVENT,
      event: {
        at: nowIso(),
        runId:meta.runId || "",
        mode:meta.mode || "",
        segmentIndex: event.segmentIndex || meta.segmentIndex || 1,
        segmentTotal: event.segmentTotal || meta.segmentTotal || 1,
        dataDateStart: event.dataDateStart || meta.dateStart || "",
        dataDateEnd: event.dataDateEnd || meta.dateEnd || "",
        fileIndex,
        fileTotal,
        ...event
      }
    }, window.location.origin);
  }

  function workflowUrl(path, options = {}, extraParams = {}) {
    const url = new URL(path, window.location.origin);
    const context = options.apiContext || {};
    const isAffiliate = window.location.hostname === "affiliate.tiktok.com";
    const current = new URL(window.location.href);
    const remembered = new URLSearchParams(latestSellerApiSearch || "");
    const shopId = current.searchParams.get("oec_seller_id") || current.searchParams.get("seller_id") || current.searchParams.get("shop_id") || context.oec_seller_id || context.seller_id || context.shop_id || remembered.get("oec_seller_id") || remembered.get("seller_id");
    const defaults = isAffiliate
      ? { user_language: "vi-VN", language: "vi-VN", aid: 4331, app_name: "i18n_ecom_alliance", shop_region: "VN", oec_seller_id: shopId }
      : { locale: "vi-VN", language: "vi-VN", aid: 4068, app_name: "i18n_ecom_shop", shop_region: "VN", oec_seller_id: shopId, seller_id: shopId };
    for (const [key, value] of Object.entries(defaults)) {
      if (value && !url.searchParams.has(key)) url.searchParams.set(key, String(value));
    }
    const allowed = ["locale", "language", "lang", "user_language", "oec_seller_id", "seller_id", "shop_id", "shop_region", "aadvid", "bc_id", "aid", "app_name"];
    for (const key of allowed) {
      const value = context[key] || current.searchParams.get(key) || remembered.get(key);
      if (value && !url.searchParams.has(key)) url.searchParams.set(key, value);
    }
    for (const [key, value] of Object.entries(extraParams || {})) {
      if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
    }
    return url.toString();
  }

  async function workflowJson(path, options, { method = "POST", body, params } = {}) {
    const init = { method, credentials: "include", headers: { accept: "application/json" } };
    if (body !== undefined) {
      init.headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const response = await window.fetch(workflowUrl(path, options, params), init);
    const text = await response.text();
    const parsed = safeJsonParse(text);
    if (!response.ok) throw new Error(`${path} HTTP ${response.status}: ${truncate(text, 220)}`);
    if (!parsed) throw new Error(`${path} không trả JSON.`);
    if (parsed.code !== undefined && parsed.code !== 0) throw new Error(parsed.message || parsed.msg || `${path} code ${parsed.code}`);
    return parsed;
  }

  function exportTiming(options = {}) {
    const pollMs = Math.max(2000, Number(options.pollIntervalSec || 5) * 1000);
    const maxWaitMs = Math.max(60_000, Number(options.maxWaitMin || 30) * 60_000);
    return { pollMs, deadline: Date.now() + maxWaitMs };
  }

  function dateSeconds(value, end = false) {
    if (!value) throw new Error("Thiếu khoảng ngày export.");
    const match=String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if(!match)throw new Error(`Ngày không hợp lệ: ${value}`);
    const date=new Date(Number(match[1]),Number(match[2])-1,Number(match[3]),end?23:0,end?59:0,end?59:0,end?999:0);
    return Math.floor(date.getTime()/1000);
  }

  const DEFAULT_MAX_DAYS_BY_KIND = {
    ads: 365,
    income: 90,
    onhold: 90,
    koc_creators: 90,
    koc_videos: 90,
    koc_orders: 90
  };

  function parseLocalDate(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) throw new Error(`Ngày không hợp lệ: ${value || "(trống)"}`);
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) {
      throw new Error(`Ngày không tồn tại: ${value}`);
    }
    return date;
  }

  function formatLocalDate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function addLocalDays(date, days) {
    const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    next.setDate(next.getDate() + Number(days || 0));
    return next;
  }

  function inclusiveDays(dateStart, dateEnd) {
    const start = parseLocalDate(dateStart);
    const end = parseLocalDate(dateEnd);
    return Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
  }

  function maxDaysForKind(kind, options = {}) {
    const configured = options.maxDays?.[kind] ?? options.max_days?.[kind] ?? options.kindMaxDays?.[kind] ?? options.kind_max_days?.[kind];
    const value = Number(configured || DEFAULT_MAX_DAYS_BY_KIND[kind] || 0);
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  function splitRangeByMaxDays(dateStart, dateEnd, maxDays) {
    const start = parseLocalDate(dateStart);
    const end = parseLocalDate(dateEnd);
    if (end < start) throw new Error(`Khoảng ngày không hợp lệ: ${dateStart} - ${dateEnd}`);
    if (!maxDays || inclusiveDays(dateStart, dateEnd) <= maxDays) return [{ dateStart, dateEnd }];
    const segments = [];
    let cursor = start;
    while (cursor <= end) {
      const segmentStart = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());
      const segmentEnd = addLocalDays(segmentStart, maxDays - 1);
      if (segmentEnd > end) segmentEnd.setTime(end.getTime());
      segments.push({ dateStart: formatLocalDate(segmentStart), dateEnd: formatLocalDate(segmentEnd) });
      cursor = addLocalDays(segmentEnd, 1);
    }
    return segments;
  }

  function optionsForSegment(options, segment, index, total) {
    return {
      ...options,
      dateStart: segment.dateStart,
      dateEnd: segment.dateEnd,
      dateStartMs: String(parseLocalDate(segment.dateStart).getTime()),
      dateEndMs: String(new Date(parseLocalDate(segment.dateEnd).getFullYear(), parseLocalDate(segment.dateEnd).getMonth(), parseLocalDate(segment.dateEnd).getDate(), 23, 59, 59, 999).getTime()),
      cachedRangeFiles: total > 1 ? {} : (options.cachedRangeFiles || {}),
      segmentIndex: index,
      segmentTotal: total,
      fileIndex: index,
      fileTotal: total
    };
  }

  function validateAdsRange(options = {}) {
    const maxDays = maxDaysForKind("ads", options) || 365;
    const days = inclusiveDays(options.dateStart, options.dateEnd);
    const today = new Date();
    const todayLocal = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const oldestAllowed = addLocalDays(todayLocal, -(maxDays - 1));
    const start = parseLocalDate(options.dateStart);
    const end = parseLocalDate(options.dateEnd);
    if (days > maxDays || start < oldestAllowed || end > todayLocal) {
      throw new Error(`Ads chỉ hỗ trợ tối đa ${maxDays} ngày tính đến hiện tại. Hãy chọn khoảng từ ${formatLocalDate(oldestAllowed)} đến ${formatLocalDate(todayLocal)} hoặc ngắn hơn.`);
    }
  }

  function affiliateTimeDescriptor(options) {
    return {
      end: options.dateEnd,
      granularity: "",
      scenario: 1,
      start: options.dateStart,
      timezone_offset: -new Date().getTimezoneOffset() * 60,
      with_previous_period: false
    };
  }

  async function runMapExport(options) {
    if (options.reuseExistingMap !== false) {
      try {
        const history = await workflowJson("/api/v1/product/upload_task/list", options, { body:{ page:1, size:10, type:2 } });
        const latest = (history.record_list || [])
          .filter((item) => Number(item.download_task_type) === 1 && Number(item.status) === 1 && item.download_url)
          .sort((a, b) => Number(b.create_time || 0) - Number(a.create_time || 0))[0];
        if (latest) {
          const createdAt = Number(latest.create_time || 0) > 0 ? new Date(Number(latest.create_time) * 1000).toLocaleString("vi-VN") : "gần nhất";
          emitFileExport({ kind:"map", status:"download_url", taskId:latest.task_id, fileName:latest.filename || "Tiktoksellercenter_batchedit_all_information_template.xlsx", downloadUrl:new URL(latest.download_url, window.location.origin).toString(), message:`Dùng file Map SKU mới nhất trên TikTok (${createdAt}).` });
          return;
        }
      } catch {
        // Một số phiên Seller không mở API list; thử task cache bên dưới.
      }
    }
    if (options.reuseExistingMap !== false && options.mapCachedTaskId) {
      try {
        const cached = await workflowJson("/api/v1/product/upload_task/mget", options, { body:{ task_ids:[String(options.mapCachedTaskId)] } });
        const record = (cached.record_list || []).find((item) => String(item.task_id) === String(options.mapCachedTaskId));
        if (record?.status === 1 && record.download_url) {
          emitFileExport({ kind:"map", status:"download_url", taskId:record.task_id, fileName:record.filename || "Tiktoksellercenter_batchedit_all_information_template.xlsx", downloadUrl:new URL(record.download_url, window.location.origin).toString(), message:"Dùng file Map SKU gần nhất đã có." });
          return;
        }
      } catch {
        // Task cache cũ hết hiệu lực: tạo task mới bên dưới.
      }
    }
    const created = await workflowJson("/api/v1/product/excel/download_task/create", options, {
      body: { download_task_type: 1, is_gpr_product: false, tab_id: 2 }
    });
    const taskId = created.task_id || Object.values(created.category_id_to_task_id || {})[0];
    if (!taskId) throw new Error("Map SKU không trả task_id.");
    emitFileExport({ kind: "map", status: "waiting_file", taskId, message: "Đã tạo task Map SKU." });
    const timing = exportTiming(options);
    while (Date.now() < timing.deadline) {
      await sleep(timing.pollMs);
      const polled = await workflowJson("/api/v1/product/upload_task/mget", options, { body: { task_ids: [String(taskId)] } });
      const record = (polled.record_list || []).find((item) => String(item.task_id) === String(taskId));
      if (record?.status === 1 && record.download_url) {
        emitFileExport({ kind: "map", status: "download_url", taskId, fileName: record.filename || "Tiktoksellercenter_batchedit_all_information_template.xlsx", downloadUrl: new URL(record.download_url, window.location.origin).toString(), message: "Map SKU đã sẵn sàng." });
        return;
      }
    }
    throw new Error("Timeout chờ Map SKU.");
  }

  async function runFinanceExport(kind, options) {
    const isIncome = kind === "income";
    const version = isIncome ? "v2" : "v1";
    const fileType = isIncome ? 1 : 7;
    const period = {
      begin_date: String(dateSeconds(options.dateStart)),
      end_date: String(dateSeconds(options.dateEnd, true))
    };
    if (isIncome) period.time_type = 1;
    const listParams = isIncome ? { file_type: 1, version: 2 } : { file_type: 7 };
    const before = await workflowJson(`/api/${version}/pay/settlement/file/list`, options, {
      method: "GET",
      params: listParams
    });
    if (options.reuseExistingFiles !== false) {
      const existing = (before.data?.files || []).find((item) => [2, 3].includes(Number(item.status)) && fileRangeMatches(item, options.dateStart, options.dateEnd));
      if (existing?.file_id) {
        const download = await workflowJson("/api/v1/pay/settlement/file/download", options, { method:"GET", params:{ file_id:existing.file_id } });
        const url = download.data?.url;
        if (!url) throw new Error(`${kind} cũ không trả download URL.`);
        emitFileExport({ kind, status:"download_url", taskId:existing.file_id, fileName:existing.file_name || `${kind}.xlsx`, downloadUrl:new URL(url, window.location.origin).toString(), message:`Dùng file ${kind} đã có đúng ${options.dateStart} - ${options.dateEnd}.` });
        return;
      }
    }
    const existingIds = new Set((before.data?.files || []).map((item) => String(item.file_id || "")));
    const startedAt = Date.now();
    await workflowJson(`/api/${version}/pay/settlement/file/export`, options, {
      body: { file_type: fileType, period, statement_version: 0 }
    });
    emitFileExport({ kind, status: "waiting_file", message: `Đã yêu cầu TikTok tạo ${kind}.` });
    const timing = exportTiming(options);
    let attempt = 0;
    while (Date.now() < timing.deadline) {
      attempt += 1;
      await sleep(timing.pollMs);
      const listed = await workflowJson(`/api/${version}/pay/settlement/file/list`, options, {
        method: "GET",
        params: listParams
      });
      const files = listed.data?.files || [];
      const newReady = files
        .filter((item) => [2, 3].includes(Number(item.status)) && !existingIds.has(String(item.file_id || "")))
        .sort((a, b) => Number(b.create_time || 0) - Number(a.create_time || 0))[0];
      const recentReady = files
        .filter((item) => [2, 3].includes(Number(item.status)) && Number(item.create_time || 0) >= startedAt - 5 * 60_000)
        .sort((a, b) => Number(b.create_time || 0) - Number(a.create_time || 0))[0];
      const ready = newReady || (attempt >= 3 ? recentReady : null);
      emitFileExport({ kind, status: "waiting_file", message: `Poll ${attempt}: ${files.length} file, ${files.filter((item) => [2, 3].includes(Number(item.status))).length} sẵn sàng.` });
      if (!ready?.file_id) continue;
      const download = await workflowJson("/api/v1/pay/settlement/file/download", options, {
        method: "GET",
        params: { file_id: ready.file_id }
      });
      const url = download.data?.url;
      if (!url) throw new Error(`${kind} không trả download URL.`);
      emitFileExport({ kind, status: "download_url", taskId: ready.file_id, fileName: ready.file_name || `${kind}.xlsx`, downloadUrl: new URL(url, window.location.origin).toString(), message: `${kind} đã sẵn sàng.` });
      return;
    }
    throw new Error(`Timeout chờ ${kind}.`);
  }

  const ADS_EXPORT_FIELDS = [
    "campaign_name", "campaign_id", "product_id", "shop_content_type", "material_name", "item_id",
    "tt_account_name", "item_create_time", "item_delivery_status", "item_authorization_type", "mixed_real_cost",
    "onsite_roi2_shopping_sku", "mixed_real_cost_per_onsite_roi2_shopping_sku", "onsite_roi2_shopping_value",
    "onsite_mixed_real_roi2_shopping", "roi2_show_cnt", "roi2_click_cnt", "roi2_ctr", "onsite_shopping_sku_cvr",
    "play_2s_rate", "play_6s_rate", "play_first_quartile_rate", "play_midpoint_rate", "play_third_quartile_rate",
    "play_over_rate", "extra_currency"
  ];

  async function runAdsExport(options) {
    const fallback = {
      aadvid: options.apiContext?.aadvid,
      sellerId: options.apiContext?.oec_seller_id || options.apiContext?.seller_id,
      bcId: options.apiContext?.bc_id,
      name: "Ads hiện tại"
    };
    const accounts = (Array.isArray(options.adsAccounts) && options.adsAccounts.length ? options.adsAccounts : [fallback])
      .filter((item) => item?.aadvid);
    if (!accounts.length) throw new Error("Chưa có tài khoản Ads. Bấm Tải danh sách Ads và chọn ít nhất một tài khoản.");
    const adsCanonicalFileName = (account, index, total) => {
      const suffix = total > 1
        ? ` - ${String(account?.name || account?.aadvid || index + 1).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").slice(0, 80)}`
        : "";
      return `creative data for product campaigns (${options.dateStart} 00 ~ ${options.dateEnd} 23)${suffix}.xlsx`;
    };
    const isCreativeAdsTask = (item) => {
      const name = String(item?.file_name || item?.filename || item?.name || "").toLowerCase();
      return /creative\s+data\s+for\s+product\s+campaigns|product\s+campaigns/.test(name);
    };

    for (let index = 0; index < accounts.length; index += 1) {
      const account = accounts[index];
      const label = account.name || account.aadvid;
      const accountOptions = {
        ...options,
        apiContext: {
          ...(options.apiContext || {}),
          aadvid: String(account.aadvid),
          oec_seller_id: String(account.sellerId || options.apiContext?.oec_seller_id || options.apiContext?.seller_id || ""),
          seller_id: String(account.sellerId || options.apiContext?.seller_id || options.apiContext?.oec_seller_id || ""),
          bc_id: String(account.bcId || options.apiContext?.bc_id || "")
        }
      };
      const prefix = `${index + 1}/${accounts.length} · ${label}`;
      const startedAt = Date.now();
      const history = await workflowJson("/oec_ads/shopping/v1/oec/stat/download_task/query", accountOptions, {
        body: { download_scene: "offline_export" }
      });
      const desiredRange = `${options.dateStart}~${options.dateEnd}`;
      const taskRange = (item) => {
        const name = String(item?.file_name || "");
        const match = name.match(/(\d{4}-\d{2}-\d{2})(?:\s+\d{1,2}(?::\d{2})?)?\s*[~–—]+\s*(\d{4}-\d{2}-\d{2})(?:\s+\d{1,2}(?::\d{2})?)?/);
        if (match) return `${match[1]}~${match[2]}`;
        const compact = name.match(/(\d{8})\s*[~–—-]+\s*(\d{8})/);
        const iso = value => `${value.slice(0,4)}-${value.slice(4,6)}-${value.slice(6,8)}`;
        return compact ? `${iso(compact[1])}~${iso(compact[2])}` : "";
      };
      const matchingTasks = options.reuseExistingAds === false ? [] : (history.offline_tasks || []).filter((item) => taskRange(item) === desiredRange && isCreativeAdsTask(item));
      let matching = matchingTasks.find((item) => item.task_status === "SUCCESS" && item.url) || matchingTasks[0] || null;
      let taskId = matching?.download_id || "";
      if (matching?.task_status === "SUCCESS" && matching.url) {
        emitFileExport({ kind: "ads", status: "download_url", taskId, accountIndex: index + 1, accountTotal: accounts.length, fileName: adsCanonicalFileName(account, index, accounts.length), downloadUrl: matching.url, message: `${prefix} · dùng ngay file Ads Creative đã có đúng ${options.dateStart} - ${options.dateEnd}.` });
        continue;
      }
      if (matching) {
        emitFileExport({ kind: "ads", status: "waiting_file", taskId, accountIndex: index + 1, accountTotal: accounts.length, message: `${prefix} · đã có task đúng khoảng ngày (${matching.task_status || "đang xử lý"}); tiếp tục chờ task này.` });
      } else {
        emitFileExport({ kind: "ads", status: "exporting", accountIndex: index + 1, accountTotal: accounts.length, message: `${prefix} · không có file sẵn đúng ngày; đang tạo export mới.` });
        const created = await workflowJson("/oec_ads/shopping/v1/oec/stat/post_campaign_list", accountOptions, {
          body: {
            action: "offline_download", campaign_shop_automation_type: 2, campaign_status: ["no_delete"],
            end_time: options.dateEnd, external_type_list: ["304", "307"], keyword: "", keyword_type: 0,
            order_field: "onsite_roi2_shopping_value", order_type: 1, page: 1,
            query_list: ADS_EXPORT_FIELDS, start_time: options.dateStart
          }
        });
        taskId = created.extra?.task_id;
        if (!taskId) throw new Error(`${prefix} · Ads không trả task_id.`);
      }
      const timing = exportTiming({ ...options, maxWaitMin: Number(options.adsMaxWaitMin || 6) });
      let attempt = 0;
      let finished = false;
      while (Date.now() < timing.deadline) {
        attempt += 1;
        await sleep(timing.pollMs);
        const polled = await workflowJson("/oec_ads/shopping/v1/oec/stat/download_task/query", accountOptions, {
          body: { download_scene: "offline_export" }
        });
        const ready = (polled.offline_tasks || []).find((item) => String(item.download_id) === String(taskId)) || (polled.offline_tasks || []).find((item) => taskRange(item) === desiredRange);
        const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
        emitFileExport({ kind: "ads", status: "waiting_file", taskId, accountIndex: index + 1, accountTotal: accounts.length, message: `${prefix} · poll ${attempt}: ${ready?.task_status || "chưa thấy task"} · đã chờ ${elapsedSec}s.` });
        if (ready?.task_status === "SUCCESS" && ready.url) {
          emitFileExport({ kind: "ads", status: "download_url", taskId, accountIndex: index + 1, accountTotal: accounts.length, fileName: adsCanonicalFileName(account, index, accounts.length), downloadUrl: ready.url, message: `${prefix} · file Ads Creative đã sẵn sàng.` });
          finished = true;
          break;
        }
      }
      if (!finished) throw new Error(`${prefix} · quá 6 phút chưa lấy được Ads ${options.dateStart} - ${options.dateEnd}; các file khác vẫn được xử lý.`);
    }
  }

  async function loadAdsAccounts(requestId, options = {}) {
    try {
      const remembered = new URLSearchParams(latestSellerApiSearch || "");
      let sellerId = options.apiContext?.oec_seller_id || options.apiContext?.seller_id || new URL(location.href).searchParams.get("oec_seller_id") || remembered.get("oec_seller_id") || remembered.get("seller_id") || "";
      if (!sellerId) throw new Error("Chưa xác định được Seller ID. Chờ trang Seller tải xong rồi thử lại.");
      let shopName = "";
      let shopAvatar = "";
      const pickAvatar = (logo) => logo?.url_list?.[0] || logo?.url_list?.[1] || "";
      try {
        const sellerInfo = await workflowJson("/api/v1/seller/get", options, {
          method: "GET",
          params: { locale: "vi-VN", language: "vi-VN", oec_seller_id: sellerId, seller_id: sellerId }
        });
        const seller = sellerInfo.data?.seller || {};
        shopName = seller.shop_name || seller.global_shop_name || seller.seller_name || shopName;
        shopAvatar = pickAvatar(seller.logo) || pickAvatar(sellerInfo.data?.audit_logo) || shopAvatar;
        sellerId = String(seller.seller_id || sellerId);
      } catch {
        // Fallback below.
      }
      try {
        const sellers = await workflowJson("/api/v1/seller/workbench/get_all_sellers", options, {
          method: "POST",
          params: { locale: "vi-VN", language: "vi-VN", oec_seller_id: sellerId, seller_id: sellerId }
        });
        const sellerRows = Object.entries(sellers.data?.sellers_data || {});
        const selected = sellerRows.find(([key]) => String(key) === String(sellerId)) || sellerRows[0];
        const globalSeller = selected?.[1]?.global_seller || {};
        const shop = (globalSeller.seller_map || []).find((item) => String(item.seller_id) === String(sellerId)) || globalSeller.seller_map?.[0] || {};
        sellerId = String(globalSeller.global_seller_id || shop.seller_id || selected?.[0] || sellerId);
        shopName = shopName || shop.shop_name || globalSeller.seller_name || "";
        shopAvatar = shopAvatar || pickAvatar(shop.logo) || "";
      } catch {
        // Shop profile is enrichment only; account loading can continue with the known Seller ID.
      }
      const response = await workflowJson("/oec_ads/shopping/v1/oec/get_onboard_info", options, {
        method: "GET",
        params: { locale: "vi", language: "vi", oec_seller_id: sellerId }
      });
      const bcInfo = response.data?.bind_bc_info || {};
      const bcId = bcInfo.id || options.apiContext?.bc_id || new URL(location.href).searchParams.get("bc_id") || "";
      const primaryAdvId = String(response.data?.primary_adv_id || "");
      const accounts = (response.data?.adv_info_in_bc || []).filter((item) => Number(item.status) === 4 && item.id).map((item) => ({
        aadvid: String(item.id), name: item.name || String(item.id), status: item.status,
        sellerId: String(sellerId), bcId: String(bcId), bcName: bcInfo.name || "",
        currency: item.currency?.name || "", role: item.role, isPrimary: String(item.id) === primaryAdvId
      }));
      window.postMessage({ type: ADS_ACCOUNTS_RESULT_EVENT, requestId, result: { accounts, sellerId: String(sellerId), shopName, shopAvatar, bcId: String(bcId), primaryAdvId, source: "seller-workbench-and-onboard" } }, location.origin);
    } catch (error) {
      window.postMessage({ type: ADS_ACCOUNTS_RESULT_EVENT, requestId, error: String(error?.message || error) }, location.origin);
    }
  }

  const AFFILIATE_CREATOR_LIST_STATS = [1, 2, 3, 5, 24, 6, 20, 61, 51, 71, 37, 30, 40, 43, 36, 70, 34, 35, 32, 38, 60, 50, 21, 31, 22, 41, 23, 42, 10];
  const AFFILIATE_CREATOR_EXPORT_STATS = [2, 24, 20, 40, 30, 34, 38, 35, 10, 60, 50];
  const AFFILIATE_VIDEO_LIST_STATS = [11, 5, 1, 12, 3, 2, 4, 5, 30, 31, 40, 46, 44, 41, 32, 22, 23, 42, 43, 34, 33];
  const AFFILIATE_VIDEO_EXPORT_STATS = [2, 12, 30, 40, 31, 46, 44, 41, 32, 22, 23, 42, 43, 34, 33];
  const AFFILIATE_AVAILABLE_CHART_TYPES = [31, 33, 41, 50, 51, 52, 53];

  async function affiliateTotal(path, filter, sortField, statsTypes, options, params = {}) {
    const response = await workflowJson(path, options, {
      params,
      body: {
        request: { requests: [{
          filter,
          list_control: { pagination: { page: 0, size: 10 }, rules: [{ direction: 2, field: sortField }] },
          stats_types: statsTypes,
          time_descriptor: affiliateTimeDescriptor(options)
        }] },
        version: 2
      }
    });
    return Number(response.data?.segments?.[0]?.list_control?.next_pagination?.total || 0);
  }

  async function getAffiliateAvailableDataEnd(kind, options) {
    const isVideo = kind === "koc_videos";
    const chartType = isVideo ? 41 : 31;
    const response = await workflowJson("/api/v2/insights/affiliate/seller/available/date", options, {
      params: affiliateDownloadParams(options, isVideo ? { use_content_type_definition: 1 } : {}),
      body: {
        request: { params: AFFILIATE_AVAILABLE_CHART_TYPES.map((chart_types) => ({ chart_types })) },
        version: "2"
      }
    });
    const segment = response.data?.segments?.[0] || {};
    const result = (segment.results || []).find((item) => Number(item.chart_types) === chartType);
    const matched = compactDateToIso(result?.available_date);
    if (matched) return matched;
    return compactDateToIso(segment.available_date);
  }

  async function normalizeAffiliateOptionsForAvailableDate(kind, options) {
    let availableDataEnd = "";
    try {
      availableDataEnd = await getAffiliateAvailableDataEnd(kind, options);
    } catch (error) {
      emitFileExport({
        kind,
        status: "waiting_file",
        message: `Không đọc được ngày sẵn sàng KOC (${String(error?.message || error)}); tiếp tục dùng khoảng API exclusive-end.`
      });
      const apiDateEnd = addIsoDays(options.dateEnd, 1);
      const endDate = parseLocalDate(apiDateEnd);
      const apiEndMs = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate(), 23, 59, 59, 999).getTime();
      return { ...options, dateEnd: apiDateEnd, dateEndMs: String(apiEndMs), kocRequestedDateEnd: options.dateEnd, kocDataDateEnd: options.dateEnd };
    }
    if (!availableDataEnd) {
      const apiDateEnd = addIsoDays(options.dateEnd, 1);
      const endDate = parseLocalDate(apiDateEnd);
      const apiEndMs = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate(), 23, 59, 59, 999).getTime();
      return { ...options, dateEnd: apiDateEnd, dateEndMs: String(apiEndMs), kocRequestedDateEnd: options.dateEnd, kocDataDateEnd: options.dateEnd };
    }

    // Affiliate Creator/Video exports use an exclusive end date in the request:
    // a request 2026-06-15 -> 2026-06-22 creates file 20260615-20260621.
    // TikTok's available_date is the last included data day, so clamp request
    // end to min(user_end, available_date + 1 day).
    const dataDateEnd = minIsoDate(options.dateEnd, availableDataEnd);
    const apiDateEnd = addIsoDays(dataDateEnd, 1);
    if (parseLocalDate(apiDateEnd) <= parseLocalDate(options.dateStart)) {
      throw new Error(`${kind} chưa có dữ liệu phù hợp: ngày sẵn sàng ${availableDataEnd} nhỏ hơn hoặc bằng ngày bắt đầu ${options.dateStart}.`);
    }
    if (dataDateEnd !== options.dateEnd) {
      emitFileExport({
        kind,
        status: "retrying",
        message: `TikTok KOC chỉ có dữ liệu đến ${availableDataEnd}; dùng khoảng dữ liệu ${options.dateStart} - ${dataDateEnd} và API end ${apiDateEnd}.`
      });
    }
    const endDate = parseLocalDate(apiDateEnd);
    const apiEndMs = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate(), 23, 59, 59, 999).getTime();
    return {
      ...options,
      dateEnd: apiDateEnd,
      dateEndMs: String(apiEndMs),
      kocRequestedDateEnd: options.dateEnd,
      kocDataDateEnd: dataDateEnd,
      kocAvailableDateEnd: availableDataEnd
    };
  }

  async function runAffiliateInsightExport(kind, options) {
    options = await normalizeAffiliateOptionsForAvailableDate(kind, options);
    const isVideo = kind === "koc_videos";
    const listPath = isVideo
      ? "/api/v2/insights/affiliate/seller/creator/video/list"
      : "/api/v2/insights/affiliate/seller/creator/filter_list";
    const exportPath = isVideo
      ? "/api/v3/insights/affiliate/seller/creator/video/list/export"
      : "/api/v3/insights/affiliate/seller/creator/filter_list/export";
    const filter = isVideo ? { filter_type: 1 } : {};
    const sortField = isVideo ? "SELLER_CREATOR_VIDEO_LIST_REVENUE" : "SELLER_CREATOR_FILTER_LIST_REVENUE";
    const subModule = isVideo ? 4 : 5;
    const baseFilePrefix = isVideo ? "Video_List" : "Creator_List";
    const listStats = isVideo ? AFFILIATE_VIDEO_LIST_STATS : AFFILIATE_CREATOR_LIST_STATS;
    const exportStats = isVideo ? AFFILIATE_VIDEO_EXPORT_STATS : AFFILIATE_CREATOR_EXPORT_STATS;
    const listParams = affiliateDownloadParams(options, isVideo ? { use_content_type_definition: 1 } : {});
    const exportParams = affiliateDownloadParams(options, isVideo ? { use_content_type_definition: 1 } : {});
    const historyParams = affiliateDownloadParams(options);
    const startedAt = Date.now();
    const total = await affiliateTotal(listPath, filter, sortField, listStats, options, listParams);
    if (total <= 0) throw new Error(`${kind} chưa có dữ liệu trong khoảng ngày đã chọn.`);
    const minExpectedBytes = (rowCount) => {
      const n = Math.max(0, Number(rowCount || 0));
      if (n >= 100) return 20000;
      if (n >= 20) return 12000;
      return 4096;
    };
    const probeKocExportFile = async (downloadUrl, fileName, taskId, source) => {
      const minBytes = minExpectedBytes(total);
      let blobSize = 0;
      try {
        const probe = await fetch(downloadUrl, { credentials: "include", cache: "no-store" });
        if (!probe.ok) throw new Error(`HTTP ${probe.status}`);
        const probeBlob = await probe.blob();
        blobSize = Number(probeBlob.size || 0);
      } catch (error) {
        throw new Error(`${kind} không kiểm tra được file ${source || ""}: ${String(error?.message || error)}`);
      }
      emitFileExport({
        kind,
        status: "waiting_file",
        taskId,
        fileName,
        message: `${kind}: kiểm tra file ${source || "export"} ${blobSize.toLocaleString("vi-VN")} bytes, dự kiến tối thiểu ${minBytes.toLocaleString("vi-VN")} bytes cho ${Number(total).toLocaleString("vi-VN")} dòng.`
      });
      if (blobSize < minBytes) {
        throw new Error(`${kind} file quá nhỏ (${blobSize.toLocaleString("vi-VN")} bytes) so với ${Number(total).toLocaleString("vi-VN")} dòng; TikTok có thể trả file placeholder, cần lùi ngày/tạo lại.`);
      }
      return blobSize;
    };
    const statusNumber = (item) => Number(item?.status ?? item?.task_status ?? item?.state ?? 0);
    const taskFileName = (item) => `${item?.file_name || item?.name || baseFilePrefix}.xlsx`.replace(/\.xlsx\.xlsx$/i, ".xlsx");
    const taskIdOf = (item) => item?.task_id || item?.id || item?.file || item?.export_task_id;
    const taskTimeMs = (item) => {
      const raw = item?.create_time || item?.created_at || item?.update_time || item?.updated_at || item?.finish_time;
      const n = Number(raw || 0);
      if (!Number.isFinite(n) || n <= 0) return 0;
      return n > 1e12 ? n : n > 1e9 ? n * 1000 : 0;
    };
    const taskLooksRightKind = (item) => {
      const name = taskFileName(item).toLowerCase();
      return isVideo ? name.includes("video_list") : name.includes("creator_list");
    };
    const listHistory = async () => workflowJson("/api/v1/insights/export/task/list", options, {
      params: historyParams,
      body: { module: 22, sub_modules: [subModule], version: 1 }
    });
    const buildDownloadUrl = (taskId) => workflowUrl(`/api/v1/insights/export/file/${encodeURIComponent(taskId)}`, options, affiliateDownloadParams(options, historyParams));
    const emitReadyTask = async (item, source) => {
      const taskId = taskIdOf(item);
      const fileName = taskFileName(item);
      const downloadUrl = buildDownloadUrl(taskId);
      await probeKocExportFile(downloadUrl, fileName, taskId, source);
      emitFileExport({
        kind,
        status: "download_url",
        taskId,
        fileName,
        downloadUrl,
        dataDateStart: options.dateStart,
        dataDateEnd: options.kocDataDateEnd || options.dateEnd,
        message: `${source || "File"} ${kind} đã sẵn sàng cho khoảng ${options.dateStart} - ${options.kocDataDateEnd || options.dateEnd}.`
      });
      return true;
    };
    const pickHistoryTask = (tasks, { allowLoose = false, allowPending = false } = {}) => {
      const rows = (tasks || []).filter((item) => taskIdOf(item) && taskLooksRightKind(item));
      const completed = rows.filter((item) => statusNumber(item) === 2);
      const exact = completed.find((item) => kocFileRangeMatches(item, options.dateStart, options.dateEnd, options.kocDataDateEnd));
      if (exact) return exact;
      if (allowLoose) {
        const recentCompleted = completed
          .filter((item) => {
            const ts = taskTimeMs(item);
            return !ts || ts >= startedAt - 30 * 60 * 1000;
          })
          .sort((a, b) => taskTimeMs(b) - taskTimeMs(a));
        if (recentCompleted[0]) return recentCompleted[0];
      }
      if (allowPending) {
        const pending = rows
          .filter((item) => statusNumber(item) !== 2 && statusNumber(item) !== 3 && statusNumber(item) !== 4)
          .filter((item) => {
            const ts = taskTimeMs(item);
            return !ts || ts >= startedAt - 30 * 60 * 1000;
          })
          .sort((a, b) => taskTimeMs(b) - taskTimeMs(a));
        if (pending[0]) return pending[0];
      }
      return null;
    };
    const waitTaskReady = async (taskId, source, allowLoose = false) => {
      const timing = exportTiming(options);
      let poll = 0;
      while (Date.now() < timing.deadline) {
        await sleep(timing.pollMs);
        poll += 1;
        const listed = await listHistory();
        const tasks = listed.export_tasks || [];
        const ready = tasks.find((item) => String(taskIdOf(item)) === String(taskId));
        if (ready) {
          if (statusNumber(ready) === 2) return emitReadyTask(ready, source);
          emitFileExport({ kind, status: "waiting_file", taskId, message: `${kind}: task ${taskId} poll ${poll}, status ${statusNumber(ready)}.` });
        }
        if (allowLoose) {
          const looseReady = pickHistoryTask(tasks, { allowLoose: true, allowPending: false });
          if (looseReady && statusNumber(looseReady) === 2) return emitReadyTask(looseReady, `${source || "lịch sử"} khớp gần đúng`);
        }
      }
      throw new Error(`Timeout chờ ${kind}.`);
    };

    if (options.reuseExistingFiles !== false) {
      const history = await listHistory();
      const existing = pickHistoryTask(history.export_tasks || [], { allowLoose: false, allowPending: false });
      if (existing?.task_id || existing?.id) {
        try {
          await emitReadyTask(existing, "lịch sử");
          return;
        } catch (probeError) {
          emitFileExport({ kind, status:"waiting_file", taskId:taskIdOf(existing), fileName:taskFileName(existing), message:`Bỏ qua file ${kind} đã có vì không đạt kiểm tra: ${String(probeError?.message || probeError)}. Sẽ tạo file mới.` });
        }
      }
    }

    let exported = null;
    try {
      exported = await workflowJson(exportPath, options, {
        params: exportParams,
        body: {
          request: { requests: [{
            filter,
            list_control: { pagination: { page: 0, size: Math.max(1, total) }, rules: [{ direction: 2, field: sortField }] },
            stats_types: exportStats,
            time_descriptor: affiliateTimeDescriptor(options)
          }] },
          version: 3
        }
      });
    } catch (exportError) {
      emitFileExport({ kind, status: "waiting_file", message: `${kind}: API export trả lỗi ${String(exportError?.message || exportError)}; đang dò task đã tạo trong lịch sử.` });
      const rescueHistory = await listHistory().catch(() => null);
      const rescueTask = pickHistoryTask(rescueHistory?.export_tasks || [], { allowLoose: true, allowPending: true });
      if (rescueTask) {
        const rescueTaskId = taskIdOf(rescueTask);
        emitFileExport({ kind, status: "waiting_file", taskId: rescueTaskId, fileName: taskFileName(rescueTask), message: `${kind}: tìm thấy task lịch sử/recent sau lỗi export; tiếp tục chờ tải file.` });
        if (statusNumber(rescueTask) === 2) {
          await emitReadyTask(rescueTask, "lịch sử sau lỗi export");
          return;
        }
        await waitTaskReady(rescueTaskId, "lịch sử sau lỗi export", true);
        return;
      }
      throw exportError;
    }
    const taskId = exported?.data?.file || exported?.file || exported?.task_id;
    if (!taskId) throw new Error(`${kind} không trả export task.`);
    emitFileExport({ kind, status: "waiting_file", taskId, message: `Đã tạo task, tổng ${total} dòng.` });
    await waitTaskReady(taskId, "mới tạo", true);
  }

  async function runKocOrdersExport(options) {
    const cached = options.cachedRangeFiles?.koc_orders;
    if (options.reuseExistingFiles !== false && cached?.downloadUrl) {
      emitFileExport({ kind:"koc_orders", status:"download_url", taskId:cached.taskId, fileName:cached.fileName || `affiliate_orders_${cached.taskId || "cached"}.xlsx`, downloadUrl:cached.downloadUrl, dataDateStart:options.dateStart, dataDateEnd:options.dateEnd, message:`Dùng file Đơn KOC extension đã ghi nhận đúng ${options.dateStart} - ${options.dateEnd}.` });
      return;
    }
    if (options.reuseExistingFiles !== false) {
      const history = await workflowJson("/api/oec/pay/statement/order/export_task/list", options, { body:{ biz_scene:"affiliate_order_for_seller", page:1, party_type:1, size:20 } });
      const existing = (history.data?.affiliate_orders_export_task_list || []).find((item) => Number(item.task_status) === 3 && item.file_path && fileRangeMatches(item, options.dateStart, options.dateEnd));
      if (existing) {
        emitFileExport({ kind:"koc_orders", status:"download_url", taskId:existing.task_id, fileName:existing.file_name || `affiliate_orders_${existing.task_id}.xlsx`, downloadUrl:existing.file_path, dataDateStart:options.dateStart, dataDateEnd:options.dateEnd, message:`Dùng file Đơn KOC đã có đúng ${options.dateStart} - ${options.dateEnd}.` });
        return;
      }
    }
    const created = await workflowJson("/api/oec/pay/statement/order/seller/export_task/create", options, {
      body: {
        biz_scene: "affiliate_order_for_seller",
        file_type: 1,
        search_condition: {
          campaign_type: 1,
          op_assist_order_type: 2,
          order_create_time: { start_time: Number(options.dateStartMs), end_time: Number(options.dateEndMs) },
          promotion_position_type: 0,
          seller_sku_order_status: 0
        }
      }
    });
    const taskId = created.task_id;
    if (!taskId) throw new Error("Đơn KOC không trả task_id.");
    emitFileExport({ kind: "koc_orders", status: "waiting_file", taskId, message: "Đã tạo task Đơn KOC." });
    const timing = exportTiming(options);
    while (Date.now() < timing.deadline) {
      await sleep(timing.pollMs);
      const listed = await workflowJson("/api/oec/pay/statement/order/export_task/list", options, {
        body: { biz_scene: "affiliate_order_for_seller", page: 1, party_type: 1, size: 10 }
      });
      const ready = (listed.data?.affiliate_orders_export_task_list || []).find((item) => String(item.task_id) === String(taskId));
      if (Number(ready?.task_status) === 3 && ready.file_path) {
        emitFileExport({ kind: "koc_orders", status: "download_url", taskId, fileName: ready.file_name || `affiliate_orders_${taskId}.xlsx`, downloadUrl: ready.file_path, dataDateStart:options.dateStart, dataDateEnd:options.dateEnd, message: "Đơn KOC đã sẵn sàng." });
        return;
      }
    }
    throw new Error("Timeout chờ Đơn KOC.");
  }

  async function runFileExport(kind, options) {
    options={...options,reuseExistingFiles:options.reuseExistingByKind?.[kind]!==false};
    emitFileExport({ kind, status: "exporting", message: "Đang gọi API TikTok..." });
    try {
      if (kind === "map") await runMapExport(options);
      else if (kind === "ads") await runAdsExport(options);
      else if (kind === "income" || kind === "onhold") await runFinanceExport(kind, options);
      else if (kind === "koc_creators" || kind === "koc_videos" || kind === "koc_orders") {
        const runner = kind === "koc_orders" ? runKocOrdersExport : (opts) => runAffiliateInsightExport(kind, opts);
        try {
          await runner(options);
        } catch (firstError) {
          const shiftDate = (value, end = false) => {
            const match=String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);if(!match)throw new Error(`Ngày KOC không hợp lệ: ${value}`);
            const date = new Date(Number(match[1]),Number(match[2])-1,Number(match[3]),end?23:0,end?59:0,end?59:0,end?999:0);
            return date;
          };
          const localDate = (value) => new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
          const originalEnd = shiftDate(options.dateEnd, true);
          let lastError = firstError;
          for (let fallbackDays = 1; fallbackDays <= 3; fallbackDays += 1) {
            const end = new Date(originalEnd.getTime());
            end.setDate(end.getDate() - fallbackDays);
            const fallbackOptions = { ...options, dateStart: options.dateStart, dateEnd: localDate(end), dateStartMs: options.dateStartMs, dateEndMs: String(end.getTime()), cachedRangeFiles: {}, kocFallbackDays: fallbackDays };
            emitFileExport({ kind, status: "retrying", message: `KOC chưa sẵn sàng đến ${options.dateEnd}; tự lùi ${fallbackDays} ngày về ${fallbackOptions.dateEnd} và thử lại.` });
            try {
              await runner(fallbackOptions);
              return true;
            } catch (fallbackError) {
              lastError = fallbackError;
            }
          }
          throw new Error(`KOC lỗi lần đầu: ${String(firstError?.message || firstError)}; sau khi lùi tối đa 3 ngày vẫn lỗi: ${String(lastError?.message || lastError)}`);
        }
      }
      else throw new Error(`Không hỗ trợ export ${kind}.`);
      return true;
    } catch (error) {
      const message = String(error?.message || error);
      if (options.deferSegmentFailure) {
        emitFileExport({ kind, status: "waiting_file", message: `${kind}: lỗi đoạn ${options.segmentIndex || 1}/${options.segmentTotal || 1} (${options.dateStart} - ${options.dateEnd}): ${message}` });
        return false;
      }
      emitFileExport({ kind, status: "failed", message });
      return false;
    }
  }

  async function runFileExportBatch(kinds, options) {
    const jobs = kinds.map(async (kind, index) => {
      await sleep(index * 3000);
      if (activeFileExportKinds.has(kind)) {
        emitFileExport({ kind, status: "waiting_file", message: "File này đang chạy; giữ nguyên job hiện tại." });
        return;
      }
      activeFileExportKinds.add(kind);
      try {
        if (kind === "ads") validateAdsRange(options);
        const maxDays = kind === "ads" || kind === "orders" || kind === "map" ? 0 : maxDaysForKind(kind, options);
        const segments = maxDays ? splitRangeByMaxDays(options.dateStart, options.dateEnd, maxDays) : [{ dateStart: options.dateStart, dateEnd: options.dateEnd }];
        if (segments.length > 1) {
          emitFileExport({ kind, status: "exporting", message: `${kind}: khoảng ${options.dateStart} - ${options.dateEnd} vượt ${maxDays} ngày/file, sẽ tách ${segments.length} file.` });
        }
        let failedSegments = 0;
        for (let segmentIndex = 0; segmentIndex < segments.length; segmentIndex += 1) {
          const segment = segments[segmentIndex];
          const segmentOptions = { ...optionsForSegment(options, segment, segmentIndex + 1, segments.length), deferSegmentFailure: segments.length > 1 };
          activeRunMetaByKind.set(kind, {
            runId: options.runId || "",
            mode: options.mode || "",
            dateStart: segment.dateStart,
            dateEnd: segment.dateEnd,
            segmentIndex: segmentIndex + 1,
            segmentTotal: segments.length,
            fileIndex: segmentIndex + 1,
            fileTotal: segments.length
          });
          if (segments.length > 1) {
            emitFileExport({ kind, status: "exporting", message: `${kind}: đang lấy file ${segmentIndex + 1}/${segments.length} (${segment.dateStart} - ${segment.dateEnd}).` });
          }
          const ok = await runFileExport(kind, segmentOptions);
          if (!ok) failedSegments += 1;
          if (segmentIndex < segments.length - 1) await sleep(2500);
        }
        if (failedSegments) {
          emitFileExport({ kind, status: "failed", message: `${kind}: ${failedSegments}/${segments.length} file bị lỗi. Các file tạo được đã gửi lên server, phần lỗi sẽ được ghi rõ trong log.` });
        }
      } finally {
        activeFileExportKinds.delete(kind);
        activeRunMetaByKind.delete(kind);
      }
    });
    await Promise.allSettled(jobs);
  }

  async function inspectExistingFiles(requestId,kinds,options){
    const result={};
    const exact=(kind,item)=>result[kind]={availability:"exact",task_id:String(item?.task_id||item?.file_id||item?.download_id||item?.export_task_id||""),file_name:item?.file_name||item?.filename||"",date_start:options.dateStart,date_end:options.dateEnd,default_action:"reuse"};
    try{
      if(kinds.includes("orders")){
        const listed=await postSellerJson("/api/fulfillment/order/export_record/get",{});const cached=options.cachedRangeFiles?.orders?.taskId;
        const item=(listed.data?.export_records||[]).find(row=>row.file_key&&cached&&String(row.export_task_id)===String(cached))||(listed.data?.export_records||[]).find(row=>row.file_key&&fileRangeMatches(row,options.dateStart,options.dateEnd));
        if(item)exact("orders",item);
      }
      if(kinds.includes("map")){
        const history=await workflowJson("/api/v1/product/upload_task/list",options,{body:{page:1,size:10,type:2}});const item=(history.record_list||[]).filter(row=>Number(row.download_task_type)===1&&Number(row.status)===1&&row.download_url).sort((a,b)=>Number(b.create_time||0)-Number(a.create_time||0))[0];
        if(item)result.map={availability:"latest",task_id:String(item.task_id||""),file_name:item.filename||"Map SKU",default_action:"reuse"};
      }
      for(const kind of ["income","onhold"].filter(kind=>kinds.includes(kind))){const income=kind==="income",version=income?"v2":"v1",params=income?{file_type:1,version:2}:{file_type:7};const listed=await workflowJson(`/api/${version}/pay/settlement/file/list`,options,{method:"GET",params});const item=(listed.data?.files||[]).find(row=>[2,3].includes(Number(row.status))&&fileRangeMatches(row,options.dateStart,options.dateEnd));if(item)exact(kind,item);}
      if(kinds.includes("ads")){for(const account of options.adsAccounts||[]){const accountOptions={...options,apiContext:{...(options.apiContext||{}),aadvid:String(account.aadvid),oec_seller_id:String(account.sellerId||options.apiContext?.oec_seller_id||""),seller_id:String(account.sellerId||options.apiContext?.seller_id||"")}};const history=await workflowJson("/oec_ads/shopping/v1/oec/stat/download_task/query",accountOptions,{body:{download_scene:"offline_export"}});const item=(history.offline_tasks||[]).find(row=>row.task_status==="SUCCESS"&&row.url&&fileRangeMatches(row,options.dateStart,options.dateEnd));if(item){exact("ads",item);result.ads.account_id=String(account.aadvid);break;}}}
      for(const kind of ["koc_creators","koc_videos"].filter(kind=>kinds.includes(kind))){
        const sub=kind==="koc_videos"?4:5;
        let affiliateOptions=options;
        try { affiliateOptions=await normalizeAffiliateOptionsForAvailableDate(kind, options); } catch { affiliateOptions=options; }
        const historyParams=affiliateDownloadParams(affiliateOptions);
        const history=await workflowJson("/api/v1/insights/export/task/list",affiliateOptions,{params:historyParams,body:{module:22,sub_modules:[sub],version:1}});
        const item=(history.export_tasks||[]).find(row=>Number(row.status)===2&&kocFileRangeMatches(row,affiliateOptions.dateStart,affiliateOptions.dateEnd,affiliateOptions.kocDataDateEnd));
        if(item){
          exact(kind,item);
          result[kind].date_start=affiliateOptions.dateStart;
          result[kind].date_end=affiliateOptions.kocDataDateEnd||affiliateOptions.dateEnd;
        }
      }
      if(kinds.includes("koc_orders")){const history=await workflowJson("/api/oec/pay/statement/order/export_task/list",options,{body:{biz_scene:"affiliate_order_for_seller",page:1,party_type:1,size:20}});const item=(history.data?.affiliate_orders_export_task_list||[]).find(row=>Number(row.task_status)===3&&row.file_path&&fileRangeMatches(row,options.dateStart,options.dateEnd));if(item)exact("koc_orders",item);}
      window.postMessage({type:PREFLIGHT_RESULT_EVENT,requestId,result},location.origin);
    }catch(error){window.postMessage({type:PREFLIGHT_RESULT_EVENT,requestId,result,error:String(error?.message||error)},location.origin);}
  }

  function redactDeep(value, key = "", depth = 0) {
    const maxDepth = Math.min(20, Math.max(4, Number(settings.maxObjectDepth) || 12));
    const maxArrayItems = Math.min(2000, Math.max(20, Number(settings.maxArrayItems) || 300));
    if (depth > maxDepth) return "[max-depth]";
    if (value == null) return value;
    if (SECRET_KEY_PATTERN.test(String(key))) return `[redacted:${typeof value}]`;
    if (typeof value !== "object") return typeof value === "string" ? truncate(redactEmbeddedSecrets(value)) : value;
    if (Array.isArray(value)) {
      const items = value.slice(0, maxArrayItems).map((item) => redactDeep(item, key, depth + 1));
      if (value.length > maxArrayItems) items.push(`[truncated-array:${value.length}]`);
      return items;
    }
    const out = {};
    for (const [entryKey, entryValue] of Object.entries(value)) {
      out[entryKey] = redactDeep(entryValue, entryKey, depth + 1);
    }
    return out;
  }

  function normalizeHeaders(headers) {
    const output = {};
    if (!headers) return output;

    try {
      if (headers instanceof Headers) {
        headers.forEach((value, key) => {
          output[key.toLowerCase()] = SECRET_KEY_PATTERN.test(key) ? "[redacted:header-present]" : truncate(redactEmbeddedSecrets(String(value)));
        });
        return output;
      }

      if (Array.isArray(headers)) {
        for (const [key, value] of headers) {
          output[String(key).toLowerCase()] = SECRET_KEY_PATTERN.test(String(key)) ? "[redacted:header-present]" : truncate(redactEmbeddedSecrets(String(value)));
        }
        return output;
      }

      for (const [key, value] of Object.entries(headers)) {
        output[String(key).toLowerCase()] = SECRET_KEY_PATTERN.test(String(key)) ? "[redacted:header-present]" : truncate(redactEmbeddedSecrets(String(value)));
      }
    } catch {
      output["[headers-error]"] = "unable-to-read";
    }
    return output;
  }

  function parseBody(body) {
    if (body == null) {
      return { bodyKind: null, bodyText: "", bodyParsed: null };
    }

    if (typeof body === "string") {
      const parsed = safeJsonParse(body);
      return {
        bodyKind: parsed ? "json-text" : "text",
        bodyText: truncate(redactEmbeddedSecrets(body)),
        bodyParsed: parsed ? redactDeep(parsed) : null
      };
    }

    if (body instanceof URLSearchParams) {
      const parsed = {};
      for (const [key, value] of body.entries()) {
        parsed[key] = SECRET_KEY_PATTERN.test(key) ? "[redacted:string]" : truncate(redactEmbeddedSecrets(value));
      }
      return {
        bodyKind: "urlsearchparams",
        bodyText: truncate(body.toString()),
        bodyParsed: parsed
      };
    }

    if (body instanceof FormData) {
      const parsed = {};
      for (const [key, value] of body.entries()) {
        if (value instanceof File) {
          parsed[key] = {
            fileName: value.name,
            type: value.type,
            size: value.size
          };
        } else {
          parsed[key] = SECRET_KEY_PATTERN.test(key) ? "[redacted:string]" : truncate(redactEmbeddedSecrets(String(value)));
        }
      }
      return {
        bodyKind: "formdata",
        bodyText: "[formdata]",
        bodyParsed: parsed
      };
    }

    if (body instanceof Blob) {
      return {
        bodyKind: "blob",
        bodyText: `[blob:${body.type || "unknown"}:${body.size}]`,
        bodyParsed: null
      };
    }

    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
      return {
        bodyKind: "binary",
        bodyText: "[binary]",
        bodyParsed: null
      };
    }

    return {
      bodyKind: typeof body,
      bodyText: truncate(redactEmbeddedSecrets(String(body))),
      bodyParsed: null
    };
  }

  async function parseFetchBody(input, init) {
    if (init && Object.prototype.hasOwnProperty.call(init, "body")) {
      return parseBody(init.body);
    }
    if (input instanceof Request && !["GET", "HEAD"].includes(String(input.method || "GET").toUpperCase())) {
      try {
        return parseBody(await input.clone().text());
      } catch {
        return { bodyKind: "request-clone-error", bodyText: "", bodyParsed: null };
      }
    }
    return { bodyKind: null, bodyText: "", bodyParsed: null };
  }

  function shouldCapture(url, method) {
    if (!settings.enabled) return false;
    let parsed;
    try {
      parsed = new URL(url, window.location.href);
    } catch {
      return false;
    }

    const host = parsed.hostname;
    const path = parsed.pathname;
    const isTikTok = `${parsed.href} ${host}`.toLowerCase().includes("tiktok");
    if (!isTikTok) return false;
    if (STATIC_EXTENSIONS.test(path)) return false;
    if (settings.captureAllTikTokRequests) return true;
    if (NOISE_PATTERN.test(parsed.href)) return false;
    if (API_PATH_PATTERN.test(path)) return true;
    if (String(method || "GET").toUpperCase() !== "GET") return true;
    return false;
  }

  function mergeFetchHeaders(requestHeaders, initHeaders) {
    const merged = new Headers();
    try {
      if (requestHeaders) new Headers(requestHeaders).forEach((value, key) => merged.set(key, value));
      if (initHeaders) new Headers(initHeaders).forEach((value, key) => merged.set(key, value));
    } catch {
      return normalizeHeaders(initHeaders || requestHeaders || {});
    }
    return normalizeHeaders(merged);
  }

  function headersFromXhr(rawHeaders) {
    const headers = {};
    if (!rawHeaders) return headers;
    for (const line of rawHeaders.trim().split(/\r?\n/)) {
      const index = line.indexOf(":");
      if (index <= 0) continue;
      const key = line.slice(0, index).trim().toLowerCase();
      const value = line.slice(index + 1).trim();
      headers[key] = SECRET_KEY_PATTERN.test(key) ? "[redacted:header-present]" : truncate(redactEmbeddedSecrets(value));
    }
    return headers;
  }

  function responsePreviewFromText(text, contentType) {
    if (!settings.captureResponses) {
      return {
        bodyKind: "disabled",
        bodyText: "",
        bodyParsed: null
      };
    }

    const lower = String(contentType || "").toLowerCase();
    const looksText = lower.includes("json") || lower.includes("text") || lower.includes("javascript") || lower.includes("x-www-form-urlencoded");
    if (!looksText) {
      return {
        bodyKind: "skipped",
        bodyText: `[skipped:${contentType || "unknown"}]`,
        bodyParsed: null
      };
    }

    const parsed = safeJsonParse(text);
    return {
      bodyKind: parsed ? "json-text" : "text",
      bodyText: truncate(redactEmbeddedSecrets(text)),
      bodyParsed: parsed ? redactDeep(parsed) : null
    };
  }

  function emit(record) {
    window.postMessage(
      {
        type: RECORD_EVENT,
        record: {
          id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
          capturedAt: nowIso(),
          source: "page-hook",
          page: {
            url: redactEmbeddedSecrets(window.location.href),
            title: document.title || ""
          },
          ...record
        }
      },
      window.location.origin
    );
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (!event.data) return;
    if (event.data.type === CONTROL_EVENT) {
      settings = {
        ...settings,
        ...(event.data.settings || {})
      };
      return;
    }
    if (event.data.type === ORDER_EXPORT_START_EVENT) {
      runOrderExport(event.data.jobId, event.data.options || {}).catch((error) => {
        emitOrderExport({
          jobId: event.data.jobId,
          status: "failed",
          message: String(error?.message || error)
        });
      });
      return;
    }
    if (event.data.type === FILE_EXPORT_START_EVENT) {
      runFileExportBatch(event.data.kinds || [], event.data.options || {}).catch((error) => {
        for (const kind of event.data.kinds || []) {
          emitFileExport({ kind, status: "failed", message: String(error?.message || error) });
        }
      });
      return;
    }
    if (event.data.type === ADS_ACCOUNTS_LOAD_EVENT) loadAdsAccounts(event.data.requestId, event.data.options || {});
    if (event.data.type === PREFLIGHT_EVENT) inspectExistingFiles(event.data.requestId,event.data.kinds||[],event.data.options||{});
  });

  const originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = async function stonkFetchCapture(input, init = {}) {
      const request = input instanceof Request ? input : null;
      const url = request ? request.url : String(input);
      // Capture tắt: chỉ nhớ query Seller rất nhẹ để export có đúng seller context.
      // Không đọc body/header, clone response hay phát event làm chậm Seller UI.
      if (!settings.enabled) {
        rememberSellerApiUrl(url);
        return originalFetch.apply(this, arguments);
      }
      const start = performance.now();
      const method = String(init.method || request?.method || "GET").toUpperCase();
      rememberSellerApiUrl(url);
      const capture = shouldCapture(url, method);
      const requestHeaders = mergeFetchHeaders(request?.headers, init.headers);
      const bodyInfo = await parseFetchBody(input, init);
      rememberOrderListPayload(url, method, bodyInfo);
      const credentials = init.credentials || request?.credentials || null;

      try {
        const response = await originalFetch.apply(this, arguments);
        if (!capture) return response;

        const responseHeaders = normalizeHeaders(response.headers);
        const contentType = response.headers?.get?.("content-type") || "";
        let responseInfo = { bodyKind: "unread", bodyText: "", bodyParsed: null };

        if (settings.captureResponses) {
          try {
            const clone = response.clone();
            const text = await clone.text();
            responseInfo = responsePreviewFromText(text, contentType);
          } catch (error) {
            responseInfo = { bodyKind: "read-error", bodyText: String(error?.message || error), bodyParsed: null };
          }
        }

        emit({
          type: "fetch",
          method,
          url,
          request: {
            method,
            url,
            headers: requestHeaders,
            ...bodyInfo,
            credentials
          },
          response: {
            status: response.status,
            ok: response.ok,
            url: response.url,
            headers: responseHeaders,
            contentType,
            ...responseInfo
          },
          timing: {
            durationMs: Math.round(performance.now() - start)
          }
        });

        return response;
      } catch (error) {
        if (capture) {
          emit({
            type: "fetch",
            method,
            url,
            request: {
              method,
              url,
              headers: requestHeaders,
              ...bodyInfo,
              credentials
            },
            response: {
              status: 0,
              ok: false,
              url: "",
              headers: {},
              contentType: "",
              bodyKind: "error",
              bodyText: "",
              bodyParsed: null
            },
            timing: {
              durationMs: Math.round(performance.now() - start)
            },
            error: String(error?.message || error)
          });
        }
        throw error;
      }
    };
  }

  const OriginalXhr = window.XMLHttpRequest;
  if (typeof OriginalXhr === "function") {
    window.XMLHttpRequest = function stonkXhrCapture() {
      if (!settings.enabled) return new OriginalXhr();
      const xhr = new OriginalXhr();
      const meta = {
        method: "GET",
        url: "",
        requestHeaders: {},
        bodyInfo: { bodyKind: null, bodyText: "", bodyParsed: null },
        start: 0,
        capture: false
      };

      const originalOpen = xhr.open;
      const originalSetRequestHeader = xhr.setRequestHeader;
      const originalSend = xhr.send;

      xhr.open = function open(method, url) {
        meta.method = String(method || "GET").toUpperCase();
        meta.url = String(url || "");
        return originalOpen.apply(xhr, arguments);
      };

      xhr.setRequestHeader = function setRequestHeader(name, value) {
        const key = String(name || "").toLowerCase();
        meta.requestHeaders[key] = SECRET_KEY_PATTERN.test(key) ? "[redacted:header-present]" : truncate(redactEmbeddedSecrets(String(value)));
        return originalSetRequestHeader.apply(xhr, arguments);
      };

      xhr.send = function send(body) {
        meta.start = performance.now();
        rememberSellerApiUrl(meta.url);
        meta.capture = shouldCapture(meta.url, meta.method);
        meta.bodyInfo = parseBody(body);
        rememberOrderListPayload(meta.url, meta.method, meta.bodyInfo);

        if (meta.capture) {
          xhr.addEventListener("loadend", () => {
            const contentType = xhr.getResponseHeader("content-type") || "";
            const responseHeaders = headersFromXhr(xhr.getAllResponseHeaders());
            let responseText = "";
            let responseInfo;
            if (settings.captureResponses && xhr.responseType === "json" && xhr.response && typeof xhr.response === "object") {
              responseInfo = {
                bodyKind: "json",
                bodyText: truncate(redactEmbeddedSecrets(JSON.stringify(xhr.response))),
                bodyParsed: redactDeep(xhr.response)
              };
            } else {
              try {
                if (typeof xhr.responseText === "string") responseText = xhr.responseText;
              } catch {
                responseText = "";
              }
              responseInfo = responsePreviewFromText(responseText, contentType);
            }

            emit({
              type: "xhr",
              method: meta.method,
              url: meta.url,
              request: {
                method: meta.method,
                url: meta.url,
                headers: meta.requestHeaders,
                ...meta.bodyInfo,
                withCredentials: Boolean(xhr.withCredentials)
              },
              response: {
                status: xhr.status || 0,
                ok: xhr.status >= 200 && xhr.status < 300,
                url: meta.url,
                headers: responseHeaders,
                contentType,
                ...responseInfo
              },
              timing: {
                durationMs: Math.round(performance.now() - meta.start)
              }
            });
          });
        }

        return originalSend.apply(xhr, arguments);
      };

      return xhr;
    };
  }
})();
