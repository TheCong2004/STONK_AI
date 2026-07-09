(function () {
    if (window.__STONK_SELLER_COOKIE_LITE__) return;
    window.__STONK_SELLER_COOKIE_LITE__ = true;

    const state = { ids: {}, info: {}, timer: null, lastPayload: '' };

    function extractUrlIds() {
        const text = String(location.href || '');
        const pick = pattern => text.match(pattern)?.[1] || '';
        return {
            aadvid: pick(/[?&]aadvid=(\d+)/i),
            oec_seller_id: pick(/[?&]oec_seller_id=(\d+)/i),
            seller_id: pick(/[?&]seller_id=(\d+)/i)
        };
    }

    function sendSignal() {
        state.timer = null;
        const payload = {
            action: 'STONK_SELLER_LITE_SIGNAL',
            ids: { ...extractUrlIds(), ...state.ids },
            info: { ...state.info },
            url: location.href
        };
        const key = JSON.stringify(payload);
        if (key === state.lastPayload) return;
        state.lastPayload = key;
        try {
            chrome.runtime.sendMessage(payload, () => void chrome.runtime.lastError);
        } catch (_) {}
    }

    function scheduleSignal(delay = 400) {
        clearTimeout(state.timer);
        state.timer = setTimeout(sendSignal, delay);
    }

    window.addEventListener('message', event => {
        if (event.source !== window || event.data?.source !== 'STONK_PAGE_SNIFFER') return;
        const msg = event.data;
        if (msg.type === 'STONK_IDS_FOUND' && msg.ids) {
            state.ids = { ...state.ids, ...msg.ids };
            scheduleSignal();
        } else if (msg.type === 'STONK_SHOP_INFO' && msg.info) {
            state.info = { ...state.info, ...msg.info };
            if (msg.info.seller_id && !state.ids.seller_id) state.ids.seller_id = String(msg.info.seller_id);
            scheduleSignal();
        } else if (msg.type === 'AADVID_FOUND' && msg.aadvid) {
            state.ids.aadvid = String(msg.aadvid);
            scheduleSignal();
        }
    });

    function injectSniffer() {
        if (document.getElementById('stonk-seller-cookie-lite-sniffer')) return;
        const root = document.documentElement || document.head;
        if (!root) {
            setTimeout(injectSniffer, 20);
            return;
        }
        const script = document.createElement('script');
        script.id = 'stonk-seller-cookie-lite-sniffer';
        script.src = chrome.runtime.getURL('src/page_sniffer.js');
        script.async = false;
        script.onload = () => script.remove();
        root.appendChild(script);
    }

    injectSniffer();
    scheduleSignal(1200);
})();
